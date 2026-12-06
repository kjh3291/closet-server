-- 학번 users.student_id·PIN 테스트 (A16·A17, scripts/test-db.sh가 service_role로 실행한다)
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

  update public.users set student_id = '2021040030', student_pin_hash = 'scrypt$t$t' where id = u;
  perform pg_temp.ok('student_id_10_digits_ok', (select student_id from public.users where id = u) = '2021040030');

  foreach v in array array['202104003', '20210400301', '2021O40030', ' 2021040030', '', '２０２１０４００３０'] loop
    begin
      update public.users set student_id = v, student_pin_hash = 'scrypt$t$t' where id = u;
      rejected := false;
    exception when check_violation then
      rejected := true;
    end;
    perform pg_temp.ok('student_id_rejects_' || quote_literal(v), rejected);
  end loop;
  perform pg_temp.ok('student_id_unchanged_after_rejects', (select student_id from public.users where id = u) = '2021040030');

  update public.users set student_id = null, student_pin_hash = null where id = u;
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

  update public.users set student_id = '2099000001', student_pin_hash = 'scrypt$t$t' where id = a;
  -- 같은 계정이 같은 값을 다시 넣는 것은 위반이 아니다
  update public.users set student_id = '2099000001', student_pin_hash = 'scrypt$t$t' where id = a;
  perform pg_temp.ok('student_id_same_user_same_value_ok', (select student_id from public.users where id = a) = '2099000001');

  begin
    update public.users set student_id = '2099000001', student_pin_hash = 'scrypt$t$t' where id = b;
    perform pg_temp.ok('student_id_unique_violation', false, '다른 계정에 같은 학번이 들어감');
  exception when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    perform pg_temp.ok('student_id_unique_violation', v_constraint = 'users_student_id_key', v_constraint);
  end;

  perform pg_temp.ok('student_id_multiple_nulls',
    (select count(*) from public.users where id in (b, c) and student_id is null) = 2);

  -- 해제하면 다른 계정이 그 학번을 쓸 수 있다
  update public.users set student_id = null, student_pin_hash = null where id = a;
  update public.users set student_id = '2099000001', student_pin_hash = 'scrypt$t$t' where id = b;
  perform pg_temp.ok('student_id_reusable_after_clear', (select student_id from public.users where id = b) = '2099000001');
exception when others then
  perform pg_temp.ok('block_student_id_unique', false, sqlerrm);
end $$;

-- ───────────────────────── PIN: 학번과 함께, 실패 5번이면 10분 잠금 ─────────────────────────
do $$
declare
  u uuid;
  rejected boolean;
  i integer;
begin
  insert into public.users (token_hash) values ('sid-test-pin') returning id into u;

  -- 학번만, PIN 해시만은 거절
  begin
    update public.users set student_id = '2099000002' where id = u;
    rejected := false;
  exception when check_violation then rejected := true;
  end;
  perform pg_temp.ok('pin_pair_rejects_student_id_only', rejected);
  begin
    update public.users set student_pin_hash = 'scrypt$t$t' where id = u;
    rejected := false;
  exception when check_violation then rejected := true;
  end;
  perform pg_temp.ok('pin_pair_rejects_hash_only', rejected);

  update public.users set student_id = '2099000002', student_pin_hash = 'scrypt$t$t' where id = u;
  perform pg_temp.ok('pin_pair_both_ok', (select student_pin_hash from public.users where id = u) = 'scrypt$t$t');
  perform pg_temp.ok('pin_counters_default',
    (select pin_failed_count = 0 and pin_locked_until is null from public.users where id = u));

  for i in 1..4 loop
    perform public.fn_pin_login_failed(u);
  end loop;
  perform pg_temp.ok('pin_fail_4_counts',
    (select pin_failed_count = 4 and pin_locked_until is null from public.users where id = u));

  perform public.fn_pin_login_failed(u);
  perform pg_temp.ok('pin_fail_5th_locks_10min_and_resets',
    (select pin_failed_count = 0
            and pin_locked_until between now() + interval '9 minutes 59 seconds' and now() + interval '10 minutes 1 second'
     from public.users where id = u));

  perform public.fn_pin_login_failed(gen_random_uuid());   -- 없는 사용자: 아무 일도 없다
  perform pg_temp.ok('pin_fail_unknown_user_noop', true);

  begin
    update public.users set pin_failed_count = 5 where id = u;
    rejected := false;
  exception when check_violation then rejected := true;
  end;
  perform pg_temp.ok('pin_failed_count_max_4', rejected);
exception when others then
  perform pg_temp.ok('block_student_pin', false, sqlerrm);
end $$;

-- 권한: fn_pin_login_failed는 service_role만
do $$
begin
  perform pg_temp.ok('pin_fn_only_service_role',
    has_function_privilege('service_role', 'public.fn_pin_login_failed(uuid)', 'execute')
    and not has_function_privilege('anon', 'public.fn_pin_login_failed(uuid)', 'execute')
    and not has_function_privilege('authenticated', 'public.fn_pin_login_failed(uuid)', 'execute'));
exception when others then
  perform pg_temp.ok('block_pin_privileges', false, sqlerrm);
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
