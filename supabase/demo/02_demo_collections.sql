-- 시연 계정에 지난 수집 기록 넣기. 마이그레이션이 아니라 자동으로 실행되지 않는다.
-- 목적: 시연에서 수집 1번으로 "누적 수집 5회 → 숏패딩 지급" 장면을 보여 준다.
--   지난 기록 4건을 하루에 1건씩(서로 다른 날, 모두 100P 적립) 넣는다.
--   그래서 0P 수집을 세는지(P8)와 관계없이 시연 날 첫 수집이 5번째가 된다.
--   포인트 원장(point_ledger)에도 같은 시각·같은 수집 id로 100P씩 넣어 A3·A10 잔액과 맞춘다.
--
-- 사용(psql):  psql "$DATABASE_URL" -v user_id=<A1로 만든 시연 사용자 uuid> -v n=4 -f supabase/demo/02_demo_collections.sql
--   n: 넣을 건수(기본 4). 이미 수집 기록이 있는 사용자면 아무것도 하지 않는다(두 번 실행해도 안전).
--   센서는 활성 센서를 ID 순으로 돌려 쓴다(01_test_sensors.sql을 먼저 실행).
-- psql 전용(\if·-v 변수를 쓴다). 대시보드 SQL Editor에서는 실행되지 않는다.

\if :{?n}
\else
  \set n 4
\endif

create temp table demo_params as
select :'user_id'::uuid as user_id, :n::int as n;

do $$
declare
  p        record;
  sensors  text[];
  i        int;
  v_id     uuid;
  v_at     timestamptz;
  v_sensor text;
  v_name   text;
  v_bal    int := 0;
begin
  select * into p from pg_temp.demo_params;
  if not exists (select 1 from public.users u where u.id = p.user_id) then
    raise exception '사용자 %가 없습니다. 앱(A1)으로 먼저 만든 뒤 그 user_id를 넣으세요', p.user_id;
  end if;
  if exists (select 1 from public.collections c where c.user_id = p.user_id) then
    raise notice '사용자 %에게 이미 수집 기록이 있어 건너뜀', p.user_id;
    return;
  end if;
  select array_agg(s.id order by s.id) into sensors from public.sensors s where s.active;
  if sensors is null then
    raise exception '활성 센서가 없습니다. 01_test_sensors.sql을 먼저 실행하세요';
  end if;
  select coalesce(sum(pl.amount), 0)::int into v_bal from public.point_ledger pl where pl.user_id = p.user_id;

  for i in 1..p.n loop
    v_id := gen_random_uuid();
    v_at := date_trunc('minute', now()) - make_interval(days => p.n - i + 1);   -- 하루에 1건, 오래된 것부터
    v_sensor := sensors[1 + (i - 1) % array_length(sensors, 1)];
    select s.name into v_name from public.sensors s where s.id = v_sensor;
    v_bal := v_bal + 100;

    insert into public.collections
      (id, user_id, request_id, sensor_id, temperature_c, eco2_ppm, rssi, measured_at, points_earned, created_at, response)
    values
      (v_id, p.user_id, gen_random_uuid(), v_sensor, 3.00, 600, -65, v_at, 100, v_at,
       jsonb_build_object(
         'collection_id', v_id, 'sensor_name', v_name, 'temperature_c', 3.00, 'band', 'B3', 'feel_temp_c', 3.00,
         'points_earned', 100, 'points_reason', 'OK', 'today_collect_points', 100, 'daily_cap', 300,
         'balance', v_bal, 'new_items', '[]'::jsonb));

    insert into public.point_ledger (user_id, amount, reason, ref_id, created_at)
    values (p.user_id, 100, 'COLLECT', v_id::text, v_at);
  end loop;
  raise notice '사용자 %에게 수집 %건(각 100P)을 넣었습니다', p.user_id, p.n;
end $$;

-- 확인: 수집 수와 잔액
select (select count(*) from public.collections c where c.user_id = d.user_id) as collections,
       (select coalesce(sum(pl.amount), 0) from public.point_ledger pl where pl.user_id = d.user_id) as balance
from pg_temp.demo_params d;
