-- 학번 users.student_id 테스트 (A16, scripts/test-db.sh가 service_role로 실행한다)
-- functions_test.sql과 같은 방식: 결과를 t_results에 모으고, 실패가 있으면 마지막 블록이 예외를 낸다.
-- 같은 DB를 다른 테스트와 함께 쓰므로 사용자를 새로 만들고, 그것들로만 확인한다.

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

-- ───────────────────────── 형식: 숫자 10자리 ─────────────────────────
do $$
declare
  u uuid;
  v text;
  rejected boolean;
begin
  insert into public.users (token_hash) values ('sid-test-format') returning id into u;
  perform pg_temp.ok('student_id_default_null', (select student_id from public.users where id = u) is null);

  update public.users set student_id = '2021040030' where id = u;
  perform pg_temp.ok('student_id_10_digits_ok', (select student_id from public.users where id = u) = '2021040030');

  foreach v in array array['202104003', '20210400301', '2021O40030', ' 2021040030', '', '２０２１０４００３０'] loop
    begin
      update public.users set student_id = v where id = u;
      rejected := false;
    exception when check_violation then
      rejected := true;
    end;
    perform pg_temp.ok('student_id_rejects_' || quote_literal(v), rejected);
  end loop;
  perform pg_temp.ok('student_id_unchanged_after_rejects', (select student_id from public.users where id = u) = '2021040030');

  update public.users set student_id = null where id = u;
  perform pg_temp.ok('student_id_clear_to_null', (select student_id from public.users where id = u) is null);
exception when others then
  perform pg_temp.ok('block_student_id_format', false, sqlerrm);
end $$;

-- ───────────────────────── 고유: 한 학번은 한 계정에만, null은 여러 개 ─────────────────────────
do $$
declare
  a uuid;
  b uuid;
  c uuid;
  v_constraint text;
begin
  insert into public.users (token_hash) values ('sid-test-a') returning id into a;
  insert into public.users (token_hash) values ('sid-test-b') returning id into b;
  insert into public.users (token_hash) values ('sid-test-c') returning id into c;

  update public.users set student_id = '2099000001' where id = a;
  -- 같은 계정이 같은 값을 다시 넣는 것은 위반이 아니다
  update public.users set student_id = '2099000001' where id = a;
  perform pg_temp.ok('student_id_same_user_same_value_ok', (select student_id from public.users where id = a) = '2099000001');

  begin
    update public.users set student_id = '2099000001' where id = b;
    perform pg_temp.ok('student_id_unique_violation', false, '다른 계정에 같은 학번이 들어감');
  exception when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    perform pg_temp.ok('student_id_unique_violation', v_constraint = 'users_student_id_key', v_constraint);
  end;

  perform pg_temp.ok('student_id_multiple_nulls',
    (select count(*) from public.users where id in (b, c) and student_id is null) = 2);

  -- 해제하면 다른 계정이 그 학번을 쓸 수 있다
  update public.users set student_id = null where id = a;
  update public.users set student_id = '2099000001' where id = b;
  perform pg_temp.ok('student_id_reusable_after_clear', (select student_id from public.users where id = b) = '2099000001');
exception when others then
  perform pg_temp.ok('block_student_id_unique', false, sqlerrm);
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
