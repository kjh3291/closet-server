-- 운영자 지급 fn_admin_grant_points·fn_admin_grant_coupon 테스트 (#47, scripts/test-db.sh가 service_role로 실행한다)
-- functions_test.sql과 같은 방식: 결과를 t_results에 모으고, 실패가 있으면 마지막 블록이 예외를 낸다.
-- 같은 DB를 다른 테스트와 함께 쓰므로 사용자·품목을 새로 만들고, 그것들로만 확인한다.

create temp table t_results (
  seq    serial,
  name   text not null,
  ok     boolean not null,
  detail text
);

create function pg_temp.ok(p_name text, p_ok boolean, p_detail text default null)
returns void
language sql
as $$ insert into pg_temp.t_results (name, ok, detail) values (p_name, coalesce(p_ok, false), p_detail) $$;

-- ───────────────────────── B12 포인트 지급 ─────────────────────────
do $$
declare
  u   uuid;
  res jsonb;
  g   bigint;
begin
  insert into public.users (token_hash) values ('ag-test-points') returning id into u;

  res := public.fn_admin_grant_points(u, 1000, '  시연 보상 ', 'admin@example.com');
  g := (res->'body'->>'grant_id')::bigint;
  perform pg_temp.ok('grant_points_201', (res->>'status')::int = 201, res::text);
  perform pg_temp.ok('grant_points_body',
    (res->'body') - 'grant_id' = jsonb_build_object('user_id', u, 'amount', 1000, 'balance', 1000), res::text);
  perform pg_temp.ok('grant_points_ledger_admin',
    (select count(*) from public.point_ledger
     where user_id = u and reason = 'ADMIN' and amount = 1000 and ref_id = g::text) = 1);
  perform pg_temp.ok('grant_points_record',
    (select count(*) from public.admin_grants
     where id = g and user_id = u and kind = 'POINTS' and amount = 1000 and note = '시연 보상' and admin = 'admin@example.com') = 1);

  -- 두 번째 지급은 잔액에 더해진다 (하루 적립 상한과 무관)
  res := public.fn_admin_grant_points(u, 10000, '오류 보상', 'ops@example.com');
  perform pg_temp.ok('grant_points_adds_up', (res->'body'->>'balance')::int = 11000, res::text);

  res := public.fn_admin_grant_points(u, 0, 'x', 'admin@example.com');
  perform pg_temp.ok('grant_points_zero_400', (res->>'status')::int = 400 and res->'body'->'error'->>'code' = 'INVALID_FIELD', res::text);
  res := public.fn_admin_grant_points(u, 10001, 'x', 'admin@example.com');
  perform pg_temp.ok('grant_points_over_400', (res->>'status')::int = 400, res::text);
  res := public.fn_admin_grant_points(u, 10, '   ', 'admin@example.com');
  perform pg_temp.ok('grant_points_blank_note_400', (res->>'status')::int = 400, res::text);
  res := public.fn_admin_grant_points(gen_random_uuid(), 10, 'x', 'admin@example.com');
  perform pg_temp.ok('grant_points_unknown_user_404', (res->>'status')::int = 404 and res->'body'->'error'->>'code' = 'NOT_FOUND', res::text);
  perform pg_temp.ok('grant_points_rejects_leave_nothing',
    (select count(*) from public.admin_grants where user_id = u) = 2
    and (select count(*) from public.point_ledger where user_id = u) = 2);
exception when others then
  perform pg_temp.ok('block_grant_points', false, sqlerrm);
end $$;

-- ───────────────────────── B13 쿠폰 지급 ─────────────────────────
do $$
declare
  u        uuid;
  r_on     integer;
  r_off    integer;
  r_empty  integer;
  res      jsonb;
  g        bigint;
  c        uuid;
begin
  insert into public.users (token_hash) values ('ag-test-coupon') returning id into u;
  insert into public.rewards (name, cost, stock, valid_days, active) values ('지급 시험 품목', 1000, 2, 7, true) returning id into r_on;
  insert into public.rewards (name, cost, stock, valid_days, active) values ('판매 중지 품목', 500, 1, 3, false) returning id into r_off;
  insert into public.rewards (name, cost, stock, valid_days, active) values ('재고 없는 품목', 100, 0, 7, true) returning id into r_empty;

  res := public.fn_admin_grant_coupon(u, r_on, '시연 쿠폰', 'admin@example.com');
  g := (res->'body'->>'grant_id')::bigint;
  c := (res->'body'->>'coupon_id')::uuid;
  perform pg_temp.ok('grant_coupon_201', (res->>'status')::int = 201, res::text);
  perform pg_temp.ok('grant_coupon_body_keys',
    (select array_agg(k order by k) from jsonb_object_keys(res->'body') k)
      = array['code', 'coupon_id', 'expires_at', 'grant_id', 'reward_name', 'user_id'], res::text);
  perform pg_temp.ok('grant_coupon_code_format', res->'body'->>'code' ~ '^[0-9A-Z]{8}$', res::text);
  perform pg_temp.ok('grant_coupon_issued',
    (select count(*) from public.coupons where id = c and user_id = u and reward_id = r_on and status = 'ISSUED') = 1);
  -- 만료: 오늘(한국) + 7일 23:59:59 한국 시간
  perform pg_temp.ok('grant_coupon_expiry',
    (select expires_at from public.coupons where id = c)
      = ((now() at time zone 'Asia/Seoul')::date + 7 + time '23:59:59') at time zone 'Asia/Seoul');
  perform pg_temp.ok('grant_coupon_stock_minus_1', (select stock from public.rewards where id = r_on) = 1);
  perform pg_temp.ok('grant_coupon_no_point_change',
    not exists (select 1 from public.point_ledger where user_id = u));
  perform pg_temp.ok('grant_coupon_record',
    (select count(*) from public.admin_grants
     where id = g and kind = 'COUPON' and reward_id = r_on and coupon_id = c and amount is null and note = '시연 쿠폰') = 1);

  res := public.fn_admin_grant_coupon(u, r_off, '사과 쿠폰', 'admin@example.com');
  perform pg_temp.ok('grant_coupon_inactive_ok', (res->>'status')::int = 201, res::text);

  res := public.fn_admin_grant_coupon(u, r_empty, 'x', 'admin@example.com');
  perform pg_temp.ok('grant_coupon_out_of_stock_409',
    (res->>'status')::int = 409 and res->'body'->'error'->>'code' = 'OUT_OF_STOCK', res::text);
  res := public.fn_admin_grant_coupon(u, 999999, 'x', 'admin@example.com');
  perform pg_temp.ok('grant_coupon_unknown_reward_404', (res->>'status')::int = 404, res::text);
  res := public.fn_admin_grant_coupon(gen_random_uuid(), r_on, 'x', 'admin@example.com');
  perform pg_temp.ok('grant_coupon_unknown_user_404', (res->>'status')::int = 404, res::text);
  res := public.fn_admin_grant_coupon(u, r_on, '', 'admin@example.com');
  perform pg_temp.ok('grant_coupon_blank_note_400', (res->>'status')::int = 400, res::text);
  perform pg_temp.ok('grant_coupon_rejects_leave_nothing',
    (select count(*) from public.coupons where user_id = u) = 2
    and (select stock from public.rewards where id = r_on) = 1
    and (select stock from public.rewards where id = r_empty) = 0);
exception when others then
  perform pg_temp.ok('block_grant_coupon', false, sqlerrm);
end $$;

-- ───────────────────────── 제약·권한 ─────────────────────────
do $$
declare
  f   text;
  bad text := '';
  v_ok boolean;
begin
  -- 원장 사유는 4가지뿐
  begin
    insert into public.point_ledger (user_id, amount, reason)
    values ((select id from public.users limit 1), 10, 'GIFT');
    v_ok := false;
  exception when check_violation then
    v_ok := sqlerrm like '%point_ledger_reason_check%';
  end;
  perform pg_temp.ok('ledger_reason_check_still_strict', v_ok);

  foreach f in array array[
    'public.fn_admin_grant_points(uuid, integer, text, text)',
    'public.fn_admin_grant_coupon(uuid, integer, text, text)'
  ] loop
    if has_function_privilege('anon', f, 'execute') then bad := bad || ' anon:' || f; end if;
    if has_function_privilege('authenticated', f, 'execute') then bad := bad || ' authenticated:' || f; end if;
    if not has_function_privilege('service_role', f, 'execute') then bad := bad || ' service_role-missing:' || f; end if;
  end loop;
  perform pg_temp.ok('admin_grant_fns_only_service_role', bad = '', bad);

  perform pg_temp.ok('admin_grants_table_hidden_from_clients',
    not has_table_privilege('anon', 'public.admin_grants', 'select')
    and not has_table_privilege('authenticated', 'public.admin_grants', 'select'));
  perform pg_temp.ok('admin_grants_rls_on',
    (select relrowsecurity from pg_class where oid = 'public.admin_grants'::regclass));
exception when others then
  perform pg_temp.ok('block_admin_grant_constraints', false, sqlerrm);
end $$;

-- ───────────────────────── 결과 ─────────────────────────
select format('%s %s%s', case when ok then 'PASS' else 'FAIL' end, name,
              case when ok or detail is null then '' else ' — ' || detail end)
from pg_temp.t_results order by seq;

select format('RESULT passed=%s total=%s', count(*) filter (where ok), count(*)) from pg_temp.t_results;

do $$
begin
  if exists (select 1 from pg_temp.t_results where not ok) then
    raise exception 'SQL 테스트 실패: %', (select string_agg(name, ', ' order by seq) from pg_temp.t_results where not ok);
  end if;
end $$;
