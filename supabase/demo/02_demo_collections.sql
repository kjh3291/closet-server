-- 시연 계정에 지난 수집 기록 넣기. 마이그레이션이 아니라 자동으로 실행되지 않는다.
-- 목적: 시연에서 수집 1번으로 "누적 수집 5회 → 숏패딩 지급" 장면을 보여 준다.
--   수집 기록이 n건(기본 4)이 되도록 모자란 만큼만 넣는다: max(0, n - 기존 수).
--   센서 확인용으로 이미 수집한 기록이 있어도 그만큼 덜 넣으므로 시연 날 첫 수집이 n+1번째가 된다.
--   넣는 기록은 수집 적립이 없는 지난 날짜에 하루 1건씩, 모두 적립(fn_points_config의 수집 포인트)으로 넣는다.
--   그래서 0P 수집을 세는지(P8)와 관계없이 동작하고, 하루 상한도 넘지 않는다.
--   포인트 원장(point_ledger)에도 같은 시각·같은 수집 id로 넣어 A3·A10 잔액과 맞춘다.
--   이미 첫 보상 기준(clothes.milestone 최솟값, 지금 5회) 이상이면 넣지 않고 notice로 알린다.
--
-- 사용(psql):  psql "$DATABASE_URL" -v user_id=<A1로 만든 시연 사용자 uuid> -v n=4 -f supabase/demo/02_demo_collections.sql
--   두 번 실행해도 안전하다(이미 n건이면 아무것도 넣지 않는다).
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
  p          record;
  cfg        record;
  sensors    text[];
  v_have     int;
  v_add      int;
  v_first_ms int;
  i          int;
  v_day_back int := 0;
  v_id       uuid;
  v_at       timestamptz;
  v_sensor   text;
  v_name     text;
  v_bal      int := 0;
begin
  select * into p from pg_temp.demo_params;
  select * into cfg from public.fn_points_config();
  if not exists (select 1 from public.users u where u.id = p.user_id) then
    raise exception '사용자 %가 없습니다. 앱(A1)으로 먼저 만든 뒤 그 user_id를 넣으세요', p.user_id;
  end if;

  select count(*) into v_have from public.collections c where c.user_id = p.user_id;
  select min(cl.milestone) into v_first_ms from public.clothes cl where cl.milestone is not null;
  -- n이 첫 보상 기준 이상이면 보상 없이 기준을 넘겨 버린다(지난 수집은 보상을 지급하지 않고 넣으므로)
  if v_first_ms is not null and p.n >= v_first_ms then
    raise exception 'n(%)은 첫 보상 기준(%회)보다 작아야 합니다. 시연 날 수집으로 기준을 채워야 보상 장면이 나옵니다', p.n, v_first_ms;
  end if;
  if v_first_ms is not null and v_have >= v_first_ms then
    raise notice '사용자 %는 이미 수집 %건으로 첫 보상 기준(%회) 이상 — 넣지 않습니다. 새 계정(A1)으로 다시 하세요',
      p.user_id, v_have, v_first_ms;
    return;
  end if;
  v_add := greatest(0, p.n - v_have);
  if v_add = 0 then
    raise notice '사용자 %는 이미 수집 %건이라 넣을 것이 없습니다', p.user_id, v_have;
    return;
  end if;

  select array_agg(s.id order by s.id) into sensors from public.sensors s where s.active;
  if sensors is null then
    raise exception '활성 센서가 없습니다. 01_test_sensors.sql을 먼저 실행하세요';
  end if;
  select coalesce(sum(pl.amount), 0)::int into v_bal from public.point_ledger pl where pl.user_id = p.user_id;

  for i in 1..v_add loop
    -- 어제부터 거슬러 올라가며 수집 적립이 없는 한국 날짜를 고른다(하루 상한을 넘지 않게)
    loop
      v_day_back := v_day_back + 1;
      v_at := date_trunc('minute', now()) - make_interval(days => v_day_back);
      exit when not exists (
        select 1 from public.point_ledger pl
        where pl.user_id = p.user_id and pl.reason = 'COLLECT'
          and pl.kst_day = (v_at at time zone 'Asia/Seoul')::date);
    end loop;
    v_id := gen_random_uuid();
    v_sensor := sensors[1 + (i - 1) % array_length(sensors, 1)];
    select s.name into v_name from public.sensors s where s.id = v_sensor;
    v_bal := v_bal + cfg.collect_points;

    insert into public.collections
      (id, user_id, request_id, sensor_id, temperature_c, eco2_ppm, rssi, measured_at, points_earned, created_at, response)
    values
      (v_id, p.user_id, gen_random_uuid(), v_sensor, 3.00, 600, -65, v_at, cfg.collect_points, v_at,
       jsonb_build_object(
         'collection_id', v_id, 'sensor_name', v_name, 'temperature_c', 3.00, 'band', 'B3', 'feel_temp_c', 3.00,
         'points_earned', cfg.collect_points, 'points_reason', 'OK', 'today_collect_points', cfg.collect_points,
         'daily_cap', cfg.daily_cap, 'balance', v_bal, 'new_items', '[]'::jsonb));

    insert into public.point_ledger (user_id, amount, reason, ref_id, created_at)
    values (p.user_id, cfg.collect_points, 'COLLECT', v_id::text, v_at);
  end loop;
  raise notice '사용자 %: 기존 %건 + 새로 %건(각 %P) = %건', p.user_id, v_have, v_add, cfg.collect_points, v_have + v_add;
end $$;

-- 확인: 수집 수와 잔액
select (select count(*) from public.collections c where c.user_id = d.user_id) as collections,
       (select coalesce(sum(pl.amount), 0) from public.point_ledger pl where pl.user_id = d.user_id) as balance
from pg_temp.demo_params d;
