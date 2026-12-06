-- 학번 로그인 PIN: A17 학번 로그인에 숫자 4자리 PIN을 붙이고, 10분 동안 5번까지만 시도하게 한다 (팀 결정, 12/6).
--   A16 PUT /v1/me/student-id {student_id, pin} → student_id + student_pin_hash 저장 / {student_id: null} → 모두 지움
--   A17 POST /v1/auth/student-login {student_id, pin} → fn_pin_login_attempt로 시도 1회를 먼저 예약하고, 예약된 경우에만 PIN을 비교한다
-- PIN 원문은 DB에 오지 않는다. 서버가 scrypt로 만든 "scrypt$<salt>$<hash>"만 저장한다.
-- 학번과 PIN은 함께 있거나 함께 없다. 관리자 API(B2·B3)와 A3는 이 열들을 읽지 않는다.

alter table public.users
  add column student_pin_hash text,
  add column pin_failed_count integer not null default 0 check (pin_failed_count between 0 and 4),
  add column pin_locked_until timestamptz,
  add constraint users_student_pin_pair_check check ((student_id is null) = (student_pin_hash is null));

comment on column public.users.student_pin_hash is '학번 로그인 PIN의 scrypt 해시(scrypt$salt$hash). 원문은 저장하지 않는다';
comment on column public.users.pin_failed_count is '성공 없이 예약된 로그인 시도 수. 5번째 예약에서 잠그고 0으로 되돌린다. 로그인 성공·A16 저장 때 0';
comment on column public.users.pin_locked_until is '이 시각까지 학번 로그인 예약 거절(429 LOGIN_LOCKED)';

-- ───────────────────────── A17 시도 예약 ─────────────────────────
-- PIN을 비교하기 "전에" 문장 하나로 시도 횟수를 올린다. 행 잠금 덕분에 동시에 몇 개가 와도
-- 잠금 창(10분)마다 OK는 최대 5번이다. 5번째 예약이 잠금을 걸고 횟수를 0으로 되돌린다.
-- PIN이 맞으면 서버가 횟수·잠금을 지운다(실패는 이미 세었으므로 따로 기록하지 않는다).
--   {status: 'OK', user_id, pin_hash}  예약됨 → 서버가 PIN 비교
--   {status: 'LOCKED'}                 그 학번은 있지만 잠김 → 429
--   {status: 'NONE'}                   그 학번이 없음 → 401
create function public.fn_pin_login_attempt(p_student_id text)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id   uuid;
  v_hash text;
begin
  update public.users u
  set pin_failed_count = case when u.pin_failed_count + 1 >= 5 then 0 else u.pin_failed_count + 1 end,
      pin_locked_until = case when u.pin_failed_count + 1 >= 5 then now() + interval '10 minutes' else u.pin_locked_until end
  where u.student_id = p_student_id
    and (u.pin_locked_until is null or u.pin_locked_until <= now())
  returning u.id, u.student_pin_hash into v_id, v_hash;

  if found then
    return jsonb_build_object('status', 'OK', 'user_id', v_id, 'pin_hash', v_hash);
  end if;
  if exists (select 1 from public.users u where u.student_id = p_student_id) then
    return jsonb_build_object('status', 'LOCKED');
  end if;
  return jsonb_build_object('status', 'NONE');
end;
$$;

revoke execute on function public.fn_pin_login_attempt(text) from public, anon, authenticated;
grant execute on function public.fn_pin_login_attempt(text) to service_role;
