-- 자주 가는 곳 users.favorite_sensor_ids·fn_personal_visits 테스트 (A3·A4·A18, scripts/test-db.sh가 service_role로 실행한다)
-- student_id_test.sql과 같은 방식: 결과를 t_results에 모으고, 실패가 있으면 마지막 블록이 예외를 낸다.
-- 같은 DB를 다른 테스트와 함께 쓰므로 사용자·센서(S971~S973)를 새로 만들고, 그것들로만 확인한다.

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
  ('S971', '자주 가는 곳 센서 1', 36.62, 127.45, true),
  ('S972', '자주 가는 곳 센서 2', 36.62, 127.45, true),
  ('S973', '자주 가는 곳 센서 3', 36.62, 127.45, true);

-- ───────────────────────── 칸: 기본 빈 배열, 64개까지, 중복 없음 ─────────────────────────
do $$
declare
  u uuid;
  rejected boolean;
  v_constraint text;
begin
  insert into public.users (token_hash) values ('fav-test-column') returning id into u;
  perform pg_temp.ok('favorites_default_empty', (select favorite_sensor_ids = '{}' from public.users where id = u));

  update public.users set favorite_sensor_ids = array['S15', 'S4', 'S7'] where id = u;
  perform pg_temp.ok('favorites_keep_order',
    (select favorite_sensor_ids = array['S15', 'S4', 'S7'] from public.users where id = u));

  update public.users set favorite_sensor_ids = (select array_agg('S' || i) from generate_series(1, 64) i) where id = u;
  perform pg_temp.ok('favorites_64_ok', (select cardinality(favorite_sensor_ids) = 64 from public.users where id = u));

  begin
    update public.users set favorite_sensor_ids = (select array_agg('S' || i) from generate_series(1, 65) i) where id = u;
    rejected := false;
  exception when check_violation then
    get stacked diagnostics v_constraint = constraint_name;
    rejected := v_constraint = 'users_favorite_sensor_ids_check';
  end;
  perform pg_temp.ok('favorites_65_rejected', rejected);

  begin
    update public.users set favorite_sensor_ids = array['S4', 'S7', 'S4'] where id = u;
    rejected := false;
  exception when check_violation then
    rejected := true;
  end;
  perform pg_temp.ok('favorites_duplicate_rejected', rejected);

  begin
    update public.users set favorite_sensor_ids = null where id = u;
    rejected := false;
  exception when not_null_violation then
    rejected := true;
  end;
  perform pg_temp.ok('favorites_null_rejected', rejected);

  perform pg_temp.ok('favorites_unchanged_after_rejects',
    (select cardinality(favorite_sensor_ids) = 64 from public.users where id = u));

  update public.users set favorite_sensor_ids = '{}' where id = u;
  perform pg_temp.ok('favorites_clear_to_empty', (select favorite_sensor_ids = '{}' from public.users where id = u));
exception when others then
  perform pg_temp.ok('block_favorites_column', false, sqlerrm);
end $$;

-- ───────────────────────── fn_personal_visits ─────────────────────────
do $$
declare
  u uuid;
  other uuid;
  today date := (now() at time zone 'Asia/Seoul')::date;
  function_rows integer;
  i integer;
begin
  insert into public.users (token_hash) values ('fav-test-visits') returning id into u;
  insert into public.users (token_hash) values ('fav-test-visits-other') returning id into other;

  -- 오늘 09시에 S971 다섯 번(연타) + 09시 59분 한 번 → (S971, 오늘, 9) 한 줄
  for i in 1..5 loop
    insert into public.collections (user_id, request_id, sensor_id, temperature_c, eco2_ppm, rssi, measured_at, points_earned, created_at, response)
    values (u, gen_random_uuid(), 'S971', 10, 500, -60, now(), 0,
            ((today::timestamp + interval '9 hours' + make_interval(mins => i)) at time zone 'Asia/Seoul'), '{}');
  end loop;
  insert into public.collections (user_id, request_id, sensor_id, temperature_c, eco2_ppm, rssi, measured_at, points_earned, created_at, response)
  values (u, gen_random_uuid(), 'S971', 10, 500, -60, now(), 0,
          ((today::timestamp + interval '9 hours 59 minutes') at time zone 'Asia/Seoul'), '{}');
  -- 같은 날 10시 S971 → 다른 줄
  insert into public.collections (user_id, request_id, sensor_id, temperature_c, eco2_ppm, rssi, measured_at, points_earned, created_at, response)
  values (u, gen_random_uuid(), 'S971', 10, 500, -60, now(), 0,
          ((today::timestamp + interval '10 hours') at time zone 'Asia/Seoul'), '{}');
  -- 한국 자정 직후(00:30) S972: UTC로는 전날이지만 한국 날짜·시는 오늘 0시
  insert into public.collections (user_id, request_id, sensor_id, temperature_c, eco2_ppm, rssi, measured_at, points_earned, created_at, response)
  values (u, gen_random_uuid(), 'S972', 10, 500, -60, now(), 0,
          ((today::timestamp + interval '30 minutes') at time zone 'Asia/Seoul'), '{}');
  -- 오늘−29 23시 S972 → 포함, 오늘−30 23시 S973 → 제외
  insert into public.collections (user_id, request_id, sensor_id, temperature_c, eco2_ppm, rssi, measured_at, points_earned, created_at, response)
  values (u, gen_random_uuid(), 'S972', 10, 500, -60, now(), 0,
          (((today - 29)::timestamp + interval '23 hours') at time zone 'Asia/Seoul'), '{}');
  insert into public.collections (user_id, request_id, sensor_id, temperature_c, eco2_ppm, rssi, measured_at, points_earned, created_at, response)
  values (u, gen_random_uuid(), 'S973', 10, 500, -60, now(), 0,
          (((today - 30)::timestamp + interval '23 hours') at time zone 'Asia/Seoul'), '{}');
  -- 다른 사용자의 기록은 섞이지 않는다
  insert into public.collections (user_id, request_id, sensor_id, temperature_c, eco2_ppm, rssi, measured_at, points_earned, created_at, response)
  values (other, gen_random_uuid(), 'S973', 10, 500, -60, now(), 0,
          ((today::timestamp + interval '9 hours') at time zone 'Asia/Seoul'), '{}');

  -- 센서마다 한 줄: S971·S972 두 줄(S973은 기간 밖)
  select count(*) into function_rows from public.fn_personal_visits(u);
  perform pg_temp.ok('visits_one_row_per_sensor', function_rows = 2, format('rows=%s', function_rows));

  perform pg_temp.ok('visits_same_hour_once',
    (select v.slots from public.fn_personal_visits(u) v where v.sensor_id = 'S971')
      = array[to_char(today, 'YYYY-MM-DD') || ' 10', to_char(today, 'YYYY-MM-DD') || ' 09'],
    (select array_to_string(v.slots, ',') from public.fn_personal_visits(u) v where v.sensor_id = 'S971'));
  perform pg_temp.ok('visits_kst_midnight',
    (select (to_char(today, 'YYYY-MM-DD') || ' 00') = any (v.slots) from public.fn_personal_visits(u) v where v.sensor_id = 'S972'));
  perform pg_temp.ok('visits_today_minus_29_included',
    (select (to_char(today - 29, 'YYYY-MM-DD') || ' 23') = any (v.slots) from public.fn_personal_visits(u) v where v.sensor_id = 'S972'));
  perform pg_temp.ok('visits_today_minus_30_excluded',
    not exists (select 1 from public.fn_personal_visits(u) v where v.sensor_id = 'S973'));
  perform pg_temp.ok('visits_other_user_only_own',
    (select count(*) from public.fn_personal_visits(other)) = 1
    and (select cardinality(v.slots) from public.fn_personal_visits(other) v) = 1);
  perform pg_temp.ok('visits_recent_first',
    (select v.slots[1] from public.fn_personal_visits(u) v where v.sensor_id = 'S972') = to_char(today, 'YYYY-MM-DD') || ' 00');
  perform pg_temp.ok('visits_slot_format',
    (select bool_and(s ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}$') from public.fn_personal_visits(u) v, unnest(v.slots) s));
  perform pg_temp.ok('visits_unknown_user_empty',
    not exists (select 1 from public.fn_personal_visits(gen_random_uuid())));
exception when others then
  perform pg_temp.ok('block_personal_visits', false, sqlerrm);
end $$;

-- 많이 수집한 사용자: 기록 1500칸(3곳 × 10시 × 30일 × 시마다 2번 = 1800건)이어도 줄은 센서 수(3)이고 30일이 모두 온다.
-- 예전 모양(센서·날·시마다 한 줄)은 1500줄이라 PostgREST max-rows(1000)에 오래된 날이 잘렸다.
do $$
declare
  u uuid;
  today date := (now() at time zone 'Asia/Seoul')::date;
  raw_rows integer;
  function_rows integer;
begin
  insert into public.users (token_hash) values ('fav-test-visits-heavy') returning id into u;
  insert into public.collections (user_id, request_id, sensor_id, temperature_c, eco2_ppm, rssi, measured_at, points_earned, created_at, response)
  select u, gen_random_uuid(), s.id, 10, 500, -60, now(), 0,
         (((today - d)::timestamp + make_interval(hours => h, mins => m)) at time zone 'Asia/Seoul'), '{}'
  from (values ('S971'), ('S972'), ('S973')) s(id),
       generate_series(0, 29) d, generate_series(8, 17) h, (values (5), (35)) t(m);

  select count(*) into raw_rows from public.collections where user_id = u;
  perform pg_temp.ok('heavy_raw_over_1000', raw_rows > 1000, format('collections=%s', raw_rows));

  select count(*) into function_rows from public.fn_personal_visits(u);
  perform pg_temp.ok('heavy_rows_le_sensors', function_rows = 3, format('rows=%s', function_rows));
  perform pg_temp.ok('heavy_all_slots',
    (select sum(cardinality(v.slots)) from public.fn_personal_visits(u) v) = 3 * 10 * 30);
  perform pg_temp.ok('heavy_all_30_days',
    (select bool_and((select count(distinct left(s, 10)) from unnest(v.slots) s) = 30) from public.fn_personal_visits(u) v));
  perform pg_temp.ok('heavy_oldest_day_present',
    (select bool_and((to_char(today - 29, 'YYYY-MM-DD') || ' 08') = any (v.slots)) from public.fn_personal_visits(u) v));
exception when others then
  perform pg_temp.ok('block_personal_visits_heavy', false, sqlerrm);
end $$;

-- 권한: fn_personal_visits는 service_role만
do $$
begin
  perform pg_temp.ok('visits_fn_only_service_role',
    has_function_privilege('service_role', 'public.fn_personal_visits(uuid)', 'execute')
    and not has_function_privilege('anon', 'public.fn_personal_visits(uuid)', 'execute')
    and not has_function_privilege('authenticated', 'public.fn_personal_visits(uuid)', 'execute'));
exception when others then
  perform pg_temp.ok('block_visits_privileges', false, sqlerrm);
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
