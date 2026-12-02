-- fn_point_balances 테스트 (scripts/test-db.sh가 service_role로 실행한다)
-- functions_test.sql과 같은 방식: 결과를 t_results에 모으고, 실패가 있으면 마지막 블록이 예외를 낸다.
-- 같은 DB를 다른 테스트와 함께 쓰므로 사용자를 새로 만들고, 결과는 그 사용자들로만 거른다.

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

do $$
declare
  u1 uuid;
  u2 uuid;
  u3 uuid;   -- 원장 없음
  today date := (now() at time zone 'Asia/Seoul')::date;
  r record;
  n int;
begin
  insert into public.users (token_hash) values ('pb-test-1') returning id into u1;
  insert into public.users (token_hash) values ('pb-test-2') returning id into u2;
  insert into public.users (token_hash) values ('pb-test-3') returning id into u3;

  -- u1: 오늘 수집 100+100, 어제 수집 100(날짜는 created_at으로 정해진다), 피드백 20, 교환 -150
  insert into public.point_ledger (user_id, amount, reason, ref_id, created_at) values
    (u1, 100, 'COLLECT',  null, now()),
    (u1, 100, 'COLLECT',  null, now()),
    (u1, 100, 'COLLECT',  null, now() - interval '1 day'),
    (u1,  20, 'FEEDBACK', null, now()),
    (u1, -150, 'REDEEM',  null, now());
  -- u2: 1500행(PostgREST 1000행 제한을 넘는 양)도 한 줄로 합쳐진다
  insert into public.point_ledger (user_id, amount, reason, ref_id, created_at)
  select u2, 1, 'FEEDBACK', null, now() - interval '2 days' from generate_series(1, 1500);

  select * into r from public.fn_point_balances(array[u1], today);
  perform pg_temp.ok('balance_sum', r.balance = 170, r.balance::text);
  perform pg_temp.ok('today_collect_only_today_collect', r.today_collect = 200, r.today_collect::text);

  select * into r from public.fn_point_balances(array[u1]);
  perform pg_temp.ok('no_day_today_collect_zero', r.today_collect = 0 and r.balance = 170);

  select * into r from public.fn_point_balances(array[u2], today);
  perform pg_temp.ok('many_rows_one_line', r.balance = 1500 and r.today_collect = 0, r.balance::text);

  select count(*) into n from public.fn_point_balances(array[u3], today);
  perform pg_temp.ok('no_ledger_no_row', n = 0, n::text);

  select count(*) into n from public.fn_point_balances(array[u1, u2, u3]);
  perform pg_temp.ok('several_users', n = 2, n::text);

  select count(*) into n from public.fn_point_balances() b where b.user_id in (u1, u2, u3);
  perform pg_temp.ok('null_means_all_users', n = 2, n::text);
exception when others then
  perform pg_temp.ok('block_balances', false, sqlerrm);
end $$;

-- ───────────────────────── 실행 권한 ─────────────────────────
select pg_temp.ok('grant_anon_cannot_execute',
  not has_function_privilege('anon', 'public.fn_point_balances(uuid[], date)', 'execute'));
select pg_temp.ok('grant_authenticated_cannot_execute',
  not has_function_privilege('authenticated', 'public.fn_point_balances(uuid[], date)', 'execute'));
select pg_temp.ok('grant_service_role_can_execute',
  has_function_privilege('service_role', 'public.fn_point_balances(uuid[], date)', 'execute'));
select pg_temp.ok('invoker_empty_search_path',
  (select not p.prosecdef and p.proconfig @> array['search_path=""']
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'fn_point_balances'));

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
