-- 학번 로그인 PIN: A17 학번 로그인에 숫자 4자리 PIN을 붙이고, 5번 틀리면 10분 동안 잠근다 (팀 결정, 12/6).
--   A16 PUT /v1/me/student-id {student_id, pin} → student_id + student_pin_hash 저장 / {student_id: null} → 모두 지움
--   A17 POST /v1/auth/student-login {student_id, pin} → 틀리면 fn_pin_login_failed로 실패 횟수를 센다
-- PIN 원문은 DB에 오지 않는다. 서버가 scrypt로 만든 "scrypt$<salt>$<hash>"만 저장한다.
-- 학번과 PIN은 함께 있거나 함께 없다. 관리자 API(B2·B3)와 A3는 이 열들을 읽지 않는다.

alter table public.users
  add column student_pin_hash text,
  add column pin_failed_count integer not null default 0 check (pin_failed_count between 0 and 4),
  add column pin_locked_until timestamptz,
  add constraint users_student_pin_pair_check check ((student_id is null) = (student_pin_hash is null));

comment on column public.users.student_pin_hash is '학번 로그인 PIN의 scrypt 해시(scrypt$salt$hash). 원문은 저장하지 않는다';
comment on column public.users.pin_failed_count is '연속으로 PIN을 틀린 횟수. 5번째에 잠그고 0으로 되돌린다';
comment on column public.users.pin_locked_until is '이 시각까지 학번 로그인 거절(429 LOGIN_LOCKED)';

-- ───────────────────────── A17 PIN 실패 기록 ─────────────────────────
-- 문장 하나로 늘려서 동시에 틀려도 횟수가 빠지지 않는다. 5번째 실패면 10분 잠그고 횟수를 0으로.
create function public.fn_pin_login_failed(p_user_id uuid)
returns void
language sql
security invoker
set search_path = ''
as $$
  update public.users u
  set pin_failed_count = case when u.pin_failed_count + 1 >= 5 then 0 else u.pin_failed_count + 1 end,
      pin_locked_until = case when u.pin_failed_count + 1 >= 5 then now() + interval '10 minutes' else u.pin_locked_until end
  where u.id = p_user_id;
$$;

revoke execute on function public.fn_pin_login_failed(uuid) from public, anon, authenticated;
grant execute on function public.fn_pin_login_failed(uuid) to service_role;
