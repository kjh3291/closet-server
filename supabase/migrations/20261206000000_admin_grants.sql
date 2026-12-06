-- B12·B13 관리자 지급: 운영자가 특정 사용자에게 포인트나 쿠폰을 준다 (#47).
--   B12 POST /v1/admin/users/{id}/points  {amount, note}     → fn_admin_grant_points
--   B13 POST /v1/admin/users/{id}/coupons {reward_id, note}  → fn_admin_grant_coupon
-- 모든 지급은 admin_grants에 남긴다(누가·언제·누구에게·무엇을·왜). 포인트는 원장 사유 ADMIN으로 적립하고
-- ref_id에 admin_grants.id를 넣는다. 쿠폰은 포인트를 차감하지 않고 재고만 1 줄인다.
-- 하루 적립 상한(수집 300P)은 COLLECT만 세므로 ADMIN 지급은 상한에 들어가지 않는다.

-- 원장 사유에 ADMIN 추가 (금액 부호 검사는 그대로: REDEEM만 음수)
alter table public.point_ledger drop constraint point_ledger_reason_check;
alter table public.point_ledger add constraint point_ledger_reason_check
  check (reason in ('COLLECT', 'FEEDBACK', 'REDEEM', 'ADMIN'));

create table public.admin_grants (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.users (id) on delete cascade,
  kind       text not null check (kind in ('POINTS', 'COUPON')),
  amount     integer,                                     -- POINTS: 지급 포인트
  reward_id  integer references public.rewards (id) on delete restrict,   -- COUPON: 품목
  coupon_id  uuid references public.coupons (id) on delete set null,      -- COUPON: 발급한 쿠폰
  note       text not null check (char_length(btrim(note)) between 1 and 100),
  admin      text not null,                               -- 관리자 이메일 (B11 reviewed_by와 같은 값)
  created_at timestamptz not null default now(),
  check ((kind = 'POINTS' and amount between 1 and 10000 and reward_id is null)
      or (kind = 'COUPON' and amount is null and reward_id is not null))
);
create index admin_grants_user_idx on public.admin_grants (user_id, created_at);

alter table public.admin_grants enable row level security;
revoke all on public.admin_grants from anon, authenticated;

-- ───────────────────────── B12 포인트 지급 ─────────────────────────
create function public.fn_admin_grant_points(
  p_user_id uuid,
  p_amount  integer,
  p_note    text,
  p_admin   text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_note    text := btrim(coalesce(p_note, ''));
  v_grant   bigint;
  v_balance integer;
begin
  if p_amount is null or p_amount < 1 or p_amount > 10000 then
    return jsonb_build_object('status', 400, 'body', jsonb_build_object('error',
      jsonb_build_object('code', 'INVALID_FIELD', 'message', 'amount는 1~10000입니다')));
  end if;
  if char_length(v_note) not between 1 and 100 then
    return jsonb_build_object('status', 400, 'body', jsonb_build_object('error',
      jsonb_build_object('code', 'INVALID_FIELD', 'message', 'note는 1~100자입니다')));
  end if;

  -- 사용자 행 잠금: 같은 사용자의 수집·교환과 잔액 계산이 섞이지 않게 (설계 4.3)
  perform 1 from public.users u where u.id = p_user_id for update;
  if not found then
    return jsonb_build_object('status', 404, 'body', jsonb_build_object('error',
      jsonb_build_object('code', 'NOT_FOUND', 'message', '없는 사용자입니다')));
  end if;

  insert into public.admin_grants (user_id, kind, amount, note, admin)
  values (p_user_id, 'POINTS', p_amount, v_note, p_admin)
  returning id into v_grant;

  insert into public.point_ledger (user_id, amount, reason, ref_id)
  values (p_user_id, p_amount, 'ADMIN', v_grant::text);

  select coalesce(sum(pl.amount), 0)::integer into v_balance
  from public.point_ledger pl
  where pl.user_id = p_user_id;

  return jsonb_build_object('status', 201, 'body', jsonb_build_object(
    'grant_id', v_grant,
    'user_id',  p_user_id,
    'amount',   p_amount,
    'balance',  v_balance
  ));
end;
$$;

-- ───────────────────────── B13 쿠폰 지급 ─────────────────────────
-- A12 교환과 같은 쿠폰을 만들되 포인트는 차감하지 않는다. 판매 중지 품목도 줄 수 있다(보상·사과용).
-- 재고가 0이면 409 OUT_OF_STOCK. 만료·코드 규칙은 fn_redeem과 같다.
create function public.fn_admin_grant_coupon(
  p_user_id   uuid,
  p_reward_id integer,
  p_note      text,
  p_admin     text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  c_alphabet constant text := '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  v_note       text := btrim(coalesce(p_note, ''));
  v_reward     public.rewards%rowtype;
  v_id         uuid := gen_random_uuid();
  v_grant      bigint;
  v_expires    timestamptz;
  v_code       text;
  v_bytes      bytea;
  v_n          numeric;
  v_body       jsonb;
  v_balance    integer;
  v_attempt    integer := 0;
  v_constraint text;
  i            integer;
begin
  if char_length(v_note) not between 1 and 100 then
    return jsonb_build_object('status', 400, 'body', jsonb_build_object('error',
      jsonb_build_object('code', 'INVALID_FIELD', 'message', 'note는 1~100자입니다')));
  end if;

  perform 1 from public.users u where u.id = p_user_id for update;
  if not found then
    return jsonb_build_object('status', 404, 'body', jsonb_build_object('error',
      jsonb_build_object('code', 'NOT_FOUND', 'message', '없는 사용자입니다')));
  end if;

  select * into v_reward from public.rewards r where r.id = p_reward_id for update;
  if not found then
    return jsonb_build_object('status', 404, 'body', jsonb_build_object('error',
      jsonb_build_object('code', 'NOT_FOUND', 'message', '없는 쿠폰 품목입니다')));
  end if;
  if v_reward.stock <= 0 then
    return jsonb_build_object('status', 409, 'body', jsonb_build_object('error',
      jsonb_build_object('code', 'OUT_OF_STOCK', 'message', '지금은 교환할 수 없는 품목이에요')));
  end if;

  update public.rewards r set stock = r.stock - 1 where r.id = p_reward_id;

  select coalesce(sum(pl.amount), 0)::integer into v_balance
  from public.point_ledger pl
  where pl.user_id = p_user_id;

  v_expires := ((now() at time zone 'Asia/Seoul')::date + v_reward.valid_days + time '23:59:59')
               at time zone 'Asia/Seoul';

  -- 코드 만들기: fn_redeem과 같은 방식 (gen_random_uuid 난수 바이트 → 0-9A-Z 8자리, 겹치면 최대 10번)
  loop
    v_attempt := v_attempt + 1;
    v_bytes := uuid_send(gen_random_uuid());
    v_n := 0;
    for i in 0..15 loop
      if i not in (6, 8) then
        v_n := v_n * 256 + get_byte(v_bytes, i);
      end if;
    end loop;
    v_code := '';
    for i in 1..8 loop
      v_code := v_code || substr(c_alphabet, (mod(v_n, 36))::integer + 1, 1);
      v_n := div(v_n, 36);
    end loop;

    -- 쿠폰 행의 response는 A12 응답 모양으로 남긴다 (balance는 지급 시점 잔액, 차감 없음)
    v_body := jsonb_build_object(
      'coupon_id',   v_id,
      'code',        v_code,
      'reward_name', v_reward.name,
      'expires_at',  to_char(v_expires at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
      'balance',     v_balance
    );

    begin
      insert into public.coupons (id, user_id, reward_id, request_id, code, expires_at, response)
      values (v_id, p_user_id, p_reward_id, gen_random_uuid(), v_code, v_expires, v_body);
      exit;
    exception when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint <> 'coupons_code_key' or v_attempt >= 10 then
        raise;
      end if;
    end;
  end loop;

  insert into public.admin_grants (user_id, kind, reward_id, coupon_id, note, admin)
  values (p_user_id, 'COUPON', p_reward_id, v_id, v_note, p_admin)
  returning id into v_grant;

  return jsonb_build_object('status', 201, 'body', jsonb_build_object(
    'grant_id',    v_grant,
    'user_id',     p_user_id,
    'coupon_id',   v_id,
    'code',        v_code,
    'reward_name', v_reward.name,
    'expires_at',  v_body->>'expires_at'
  ));
end;
$$;

revoke execute on function public.fn_admin_grant_points(uuid, integer, text, text) from public, anon, authenticated;
revoke execute on function public.fn_admin_grant_coupon(uuid, integer, text, text) from public, anon, authenticated;
grant execute on function public.fn_admin_grant_points(uuid, integer, text, text) to service_role;
grant execute on function public.fn_admin_grant_coupon(uuid, integer, text, text) to service_role;
