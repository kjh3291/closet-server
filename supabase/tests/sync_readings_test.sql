-- C1 fn_save_lab_readings 테스트 (scripts/test-db.sh가 service_role로 실행한다)
-- functions_test.sql과 같은 방식: 결과를 t_results에 모으고, 실패가 있으면 마지막 블록이 예외를 낸다.
-- 같은 DB를 functions_test.sql과 함께 쓰므로 센서 번호는 S951~ 를 쓴다.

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

insert into public.sensors (id, name, lat, lng, active) values
  ('S951', '동기화 센서 1', 36.62, 127.45, true),
  ('S952', '동기화 센서 2', 36.62, 127.45, true),
  ('S953', '동기화 센서 3', 36.62, 127.45, true),
  ('S954', '동기화 센서 4', 36.62, 127.45, true),
  ('S955', '동기화 센서 5', 36.62, 127.45, true),
  ('S959', '꺼진 동기화 센서', 36.62, 127.45, false);

select pg_temp.ok('runs_as_service_role', current_user = 'service_role', current_user);

-- ───────────────────────── 최신값은 더 최근일 때만 ─────────────────────────
do $$
declare
  res jsonb;
  t0  timestamptz := date_trunc('second', now()) - interval '10 minutes';
begin
  -- S951: 앱 값이 더 최근(t0)이다. 연구실 값(t0 - 5분)은 기록만 되고 최신값을 덮지 않는다
  insert into public.sensor_latest (sensor_id, temperature_c, eco2_ppm, measured_at, source)
  values ('S951', 1.00, 400, t0, 'APP');
  -- S952: 연구실 값이 더 최근이다 → 바뀐다
  insert into public.sensor_latest (sensor_id, temperature_c, eco2_ppm, measured_at, source)
  values ('S952', 2.00, null, t0 - interval '1 hour', 'APP');

  res := public.fn_save_lab_readings(jsonb_build_array(
    jsonb_build_object('sensor_id', 'S951', 'temperature_c', 5.5, 'eco2_ppm', 500, 'measured_at', t0 - interval '5 minutes'),
    jsonb_build_object('sensor_id', 'S952', 'temperature_c', 3.25, 'eco2_ppm', null, 'measured_at', t0),
    -- S953: 최신값이 없다 → 새로. 묶음 안에 두 번 오면 늦은 것 하나만
    jsonb_build_object('sensor_id', 'S953', 'temperature_c', 4.0, 'eco2_ppm', 450, 'measured_at', t0 - interval '2 minutes'),
    jsonb_build_object('sensor_id', 'S953', 'temperature_c', 7.0, 'eco2_ppm', 470, 'measured_at', t0 - interval '1 minute')
  ));
  perform pg_temp.ok('sync_return_shape',
    res = jsonb_build_object('inserted', 4, 'unknown', 0), res::text);
  perform pg_temp.ok('sync_older_lab_keeps_newer_app',
    (select temperature_c = 1.00 and source = 'APP' and measured_at = t0 from public.sensor_latest where sensor_id = 'S951'),
    (select row_to_json(l)::text from public.sensor_latest l where sensor_id = 'S951'));
  perform pg_temp.ok('sync_older_lab_still_recorded',
    exists (select 1 from public.sensor_readings
            where sensor_id = 'S951' and source = 'LAB' and measured_at = t0 - interval '5 minutes'));
  perform pg_temp.ok('sync_newer_lab_replaces',
    (select temperature_c = 3.25 and source = 'LAB' and measured_at = t0 and eco2_ppm is null
     from public.sensor_latest where sensor_id = 'S952'));
  perform pg_temp.ok('sync_new_latest_uses_newest_in_batch',
    (select temperature_c = 7.00 and eco2_ppm = 470 and source = 'LAB'
     from public.sensor_latest where sensor_id = 'S953'));
exception when others then
  perform pg_temp.ok('block_newer_only', false, sqlerrm);
end $$;

-- ───────────────────────── 같은 측정 시각: 앱 값(APP)을 남긴다 ─────────────────────────
-- 앱은 BLE 패킷 시각을 연구실과 A6에 똑같이 보낸다. 같은 측정이면 소수점까지 있는 앱 값이 남아야 한다.
do $$
declare
  u1  uuid := (public.fn_create_user('t-tie-1')->'body'->>'user_id')::uuid;
  u2  uuid := (public.fn_create_user('t-tie-2')->'body'->>'user_id')::uuid;
  u3  uuid := (public.fn_create_user('t-tie-3')->'body'->>'user_id')::uuid;
  t   timestamptz := date_trunc('second', now()) - interval '2 minutes';
  res jsonb;
begin
  -- S954: 연구실 값(정수)이 먼저 → 같은 시각 앱 값이 바꾼다
  perform public.fn_save_lab_readings(jsonb_build_array(
    jsonb_build_object('sensor_id', 'S954', 'temperature_c', 4, 'eco2_ppm', null, 'measured_at', t)));
  res := public.fn_save_collection(u1, gen_random_uuid(), 'S954', 3.47, 612, t, -60, 'B3', 2.0);
  perform pg_temp.ok('tie_app_replaces_lab',
    (res->>'status')::int = 201 and
    (select temperature_c = 3.47 and eco2_ppm = 612 and source = 'APP' and measured_at = t
     from public.sensor_latest where sensor_id = 'S954'),
    res::text || ' / ' || (select row_to_json(l)::text from public.sensor_latest l where sensor_id = 'S954'));

  -- 같은 시각 연구실 값이 다시 와도 앱 값을 덮지 않는다
  perform public.fn_save_lab_readings(jsonb_build_array(
    jsonb_build_object('sensor_id', 'S954', 'temperature_c', 4, 'eco2_ppm', null, 'measured_at', t)));
  perform pg_temp.ok('tie_lab_keeps_app',
    (select temperature_c = 3.47 and source = 'APP' from public.sensor_latest where sensor_id = 'S954'));

  -- S955: 같은 시각 앱 값끼리는 먼저 저장된 값을 그대로 둔다
  perform public.fn_save_collection(u2, gen_random_uuid(), 'S955', 3.47, 612, t, -60, 'B3', 2.0);
  perform public.fn_save_collection(u3, gen_random_uuid(), 'S955', 3.50, 615, t, -60, 'B3', 2.0);
  perform pg_temp.ok('tie_app_keeps_first_app',
    (select temperature_c = 3.47 and eco2_ppm = 612 and source = 'APP' from public.sensor_latest where sensor_id = 'S955'));

  -- 연구실 값이 더 최근이면 앱 값을 바꾼다 (기존 규칙 그대로)
  perform public.fn_save_lab_readings(jsonb_build_array(
    jsonb_build_object('sensor_id', 'S955', 'temperature_c', 5, 'eco2_ppm', null, 'measured_at', t + interval '1 second')));
  perform pg_temp.ok('tie_newer_lab_still_replaces',
    (select temperature_c = 5.00 and source = 'LAB' from public.sensor_latest where sensor_id = 'S955'));
exception when others then
  perform pg_temp.ok('block_tie', false, sqlerrm);
end $$;

-- ───────────────────────── 중복 무시 ─────────────────────────
do $$
declare
  res    jsonb;
  m      timestamptz := date_trunc('second', now()) - interval '3 minutes';
  before bigint;
begin
  res := public.fn_save_lab_readings(jsonb_build_array(
    jsonb_build_object('sensor_id', 'S952', 'temperature_c', 3.0, 'eco2_ppm', null, 'measured_at', m)));
  perform pg_temp.ok('dup_first_inserted', (res->>'inserted')::int = 1, res::text);

  select count(*) into before from public.sensor_readings where sensor_id = 'S952';
  -- 같은 (센서, 측정 시각)을 다시, 그리고 한 묶음 안에 두 번
  res := public.fn_save_lab_readings(jsonb_build_array(
    jsonb_build_object('sensor_id', 'S952', 'temperature_c', 3.0, 'eco2_ppm', null, 'measured_at', m),
    jsonb_build_object('sensor_id', 'S952', 'temperature_c', 3.0, 'eco2_ppm', null, 'measured_at', m)));
  perform pg_temp.ok('dup_ignored_without_error', (res->>'inserted')::int = 0, res::text);
  perform pg_temp.ok('dup_no_new_rows',
    (select count(*) from public.sensor_readings where sensor_id = 'S952') = before);
  -- 앱이 같은 시각에 올린 값(APP)과는 출처가 달라 겹치지 않는다
  insert into public.sensor_readings (sensor_id, measured_at, source, temperature_c)
  values ('S951', m, 'APP', 1.0);
  res := public.fn_save_lab_readings(jsonb_build_array(
    jsonb_build_object('sensor_id', 'S951', 'temperature_c', 1.0, 'eco2_ppm', null, 'measured_at', m)));
  perform pg_temp.ok('dup_lab_and_app_are_separate', (res->>'inserted')::int = 1, res::text);
exception when others then
  perform pg_temp.ok('block_duplicate', false, sqlerrm);
end $$;

-- ───────────────────────── 모르는·꺼진 센서 ─────────────────────────
do $$
declare
  res jsonb;
  m   timestamptz := date_trunc('second', now()) - interval '1 minute';
begin
  res := public.fn_save_lab_readings(jsonb_build_array(
    jsonb_build_object('sensor_id', 'S999', 'temperature_c', 3.0, 'eco2_ppm', null, 'measured_at', m),
    jsonb_build_object('sensor_id', 'S959', 'temperature_c', 3.0, 'eco2_ppm', null, 'measured_at', m),
    jsonb_build_object('sensor_id', 'S953', 'temperature_c', 3.0, 'eco2_ppm', null, 'measured_at', m)));
  perform pg_temp.ok('unknown_counted', res = jsonb_build_object('inserted', 1, 'unknown', 2), res::text);
  perform pg_temp.ok('unknown_not_stored',
    not exists (select 1 from public.sensor_readings where sensor_id in ('S999', 'S959'))
    and not exists (select 1 from public.sensor_latest where sensor_id in ('S999', 'S959')));

  res := public.fn_save_lab_readings('[]'::jsonb);
  perform pg_temp.ok('empty_array_ok', res = jsonb_build_object('inserted', 0, 'unknown', 0), res::text);
exception when others then
  perform pg_temp.ok('block_unknown', false, sqlerrm);
end $$;

-- 배열이 아니면 오류(라우트가 500으로 기록)
do $$
begin
  perform public.fn_save_lab_readings('{}'::jsonb);
  perform pg_temp.ok('non_array_rejected', false, '예외가 나지 않음');
exception when others then
  perform pg_temp.ok('non_array_rejected', sqlstate = '22023', sqlstate || ' ' || sqlerrm);
end $$;

-- ───────────────────────── 실행 권한 ─────────────────────────
select pg_temp.ok('grant_anon_cannot_execute',
  not has_function_privilege('anon', 'public.fn_save_lab_readings(jsonb)', 'execute'));
select pg_temp.ok('grant_authenticated_cannot_execute',
  not has_function_privilege('authenticated', 'public.fn_save_lab_readings(jsonb)', 'execute'));
select pg_temp.ok('grant_service_role_can_execute',
  has_function_privilege('service_role', 'public.fn_save_lab_readings(jsonb)', 'execute'));
select pg_temp.ok('invoker_empty_search_path',
  (select not p.prosecdef and p.proconfig @> array['search_path=""']
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'fn_save_lab_readings'));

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
