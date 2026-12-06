-- 학번 등록(식별용): 운영자가 특정 사용자를 찾아 포인트·쿠폰을 지급할 수 있게 익명 계정에 학번을 선택적으로 붙인다.
--   A16 PUT /v1/me/student-id {student_id | null}  → users.student_id
-- 학번은 표시·검색용 값이며 인증(토큰 발급)에 쓰지 않는다. 토큰 방식(A1 익명 토큰)은 그대로.
-- 형식은 숫자 10자리(예: 2021040030). 한 학번은 한 계정에만(다른 계정이 이미 쓰면 서버가 409 STUDENT_ID_TAKEN).
-- null은 여러 행이 가질 수 있다(Postgres unique 기본 동작) → 학번을 넣지 않은 사용자는 제한 없음.

alter table public.users add column student_id text
  constraint users_student_id_check check (student_id ~ '^[0-9]{10}$');
alter table public.users add constraint users_student_id_key unique (student_id);

comment on column public.users.student_id is '선택 입력 학번(숫자 10자리, 예: 2021040030). 식별용이며 인증에 쓰지 않는다';
