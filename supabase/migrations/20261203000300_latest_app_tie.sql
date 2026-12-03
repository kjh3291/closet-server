-- A6 센서 최신값: 측정 시각이 같으면 연구실 값(LAB) 대신 앱 값(APP)을 남긴다.
-- 앱은 BLE 패킷의 초 단위 시각을 연구실(time=<초>)과 A6(ISO)에 똑같이 보낸다. 그래서 같은 측정이
-- 연구실 동기화(정수 기온)로 먼저 들어오면, 뒤에 온 앱 값(소수점 기온)이 "더 최근이 아니라서" 버려졌다.
-- 바뀌는 것은 sensor_latest 갱신 조건 한 줄뿐이다. 나머지 본문은 20261202000000_functions.sql과 같다.
-- 연구실 동기화(fn_save_lab_readings)는 그대로 "더 최근일 때만"이라, 같은 시각의 앱 값을 덮지 않는다.

create or replace function public.fn_save_collection(
  p_user_id       uuid,
  p_request_id    uuid,
  p_sensor_id     text,
  p_temperature_c numeric,
  p_eco2_ppm      integer,
  p_measured_at   timestamptz,
  p_rssi          integer,
  p_band          text,
  p_feel_temp_c   numeric
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_cfg          record;
  v_old          public.collections%rowtype;
  v_sensor_name  text;
  v_id           uuid := gen_random_uuid();      -- 응답에 넣으려고 먼저 만든다
  v_today        date := (now() at time zone 'Asia/Seoul')::date;
  v_temp         numeric := round(p_temperature_c, 2);
  v_points       integer;
  v_reason       text;
  v_today_before integer;
  v_balance      integer;
  v_count        integer;
  v_new_items    jsonb;
  v_body         jsonb;
begin
  select * into v_cfg from public.fn_points_config();

  -- 1) 사용자 행 잠금: 같은 사용자의 동시 수집을 한 줄로 세운다
  perform 1 from public.users u where u.id = p_user_id for update;
  if not found then
    return jsonb_build_object('status', 401, 'body', jsonb_build_object('error',
      jsonb_build_object('code', 'UNAUTHORIZED', 'message', '다시 시작해 주세요')));
  end if;

  -- 2) 같은 request_id: 내용이 같으면 처음 응답, 다르면 409
  select * into v_old
  from public.collections c
  where c.user_id = p_user_id and c.request_id = p_request_id;
  if found then
    if v_old.sensor_id = p_sensor_id
       and v_old.temperature_c = v_temp
       and v_old.eco2_ppm = p_eco2_ppm
       and v_old.measured_at = p_measured_at
       and v_old.rssi = p_rssi then
      return jsonb_build_object('status', 201, 'body', v_old.response);
    end if;
    return jsonb_build_object('status', 409, 'body', jsonb_build_object('error',
      jsonb_build_object('code', 'REQUEST_ID_CONFLICT', 'message', '같은 요청 번호로 다른 내용을 보냈습니다')));
  end if;

  -- 구간은 응답에 그대로 나가므로 형식만 확인한다 (계산은 라우트 몫)
  if p_band is null or p_band not in ('B1', 'B2', 'B3', 'B4', 'B5', 'B6') or p_feel_temp_c is null then
    return jsonb_build_object('status', 400, 'body', jsonb_build_object('error',
      jsonb_build_object('code', 'INVALID_FIELD', 'message', 'band 또는 feel_temp_c가 올바르지 않습니다')));
  end if;

  -- 3) 등록된 활성 센서인가
  select s.name into v_sensor_name
  from public.sensors s
  where s.id = p_sensor_id and s.active;
  if not found then
    return jsonb_build_object('status', 404, 'body', jsonb_build_object('error',
      jsonb_build_object('code', 'UNKNOWN_SENSOR', 'message', '등록되지 않은 센서입니다')));
  end if;

  -- 4) 포인트 판단: 같은 센서 1시간 → 하루 한도 → 적립
  select coalesce(sum(pl.amount), 0)::integer into v_today_before
  from public.point_ledger pl
  where pl.user_id = p_user_id and pl.kst_day = v_today and pl.reason = 'COLLECT';

  if exists (
    select 1 from public.collections c
    where c.user_id = p_user_id
      and c.sensor_id = p_sensor_id
      and c.points_earned > 0
      and c.created_at > now() - interval '1 hour'
  ) then
    v_points := 0;
    v_reason := 'SAME_SENSOR_WITHIN_HOUR';
  elsif v_today_before + v_cfg.collect_points > v_cfg.daily_cap then
    -- 현재 수치(100·300)에서는 "오늘 합계 >= 300"과 같다. 수치가 바뀌어도 한도를 넘지 않게 이렇게 쓴다.
    v_points := 0;
    v_reason := 'DAILY_CAP';
  else
    v_points := v_cfg.collect_points;
    v_reason := 'OK';
  end if;

  select coalesce(sum(pl.amount), 0)::integer + v_points into v_balance
  from public.point_ledger pl
  where pl.user_id = p_user_id;

  -- 5) 누적 수집 보상: 이번 수집을 포함한 저장된 수집 전부를 센다 (0P 수집 포함, 개발 명세 P8 기본값)
  select count(*)::integer + 1 into v_count
  from public.collections c
  where c.user_id = p_user_id;

  with granted as (
    insert into public.closet_items (user_id, item_id, source)
    select p_user_id, cl.id, 'MILESTONE'
    from public.clothes cl
    where cl.milestone = v_count
    on conflict (user_id, item_id) do nothing          -- 이미 가진 옷은 다시 주지 않는다
    returning item_id
  )
  select coalesce(jsonb_agg(jsonb_build_object('item_id', cl.id, 'name', cl.name) order by cl.id), '[]'::jsonb)
  into v_new_items
  from granted g
  join public.clothes cl on cl.id = g.item_id;

  -- 6) 응답(CollectionResult)을 만들고 수집과 함께 저장한다
  v_body := jsonb_build_object(
    'collection_id',        v_id,
    'sensor_name',          v_sensor_name,
    'temperature_c',        v_temp,
    'band',                 p_band,
    'feel_temp_c',          round(p_feel_temp_c, 2),
    'points_earned',        v_points,
    'points_reason',        v_reason,
    'today_collect_points', v_today_before + v_points,
    'daily_cap',            v_cfg.daily_cap,
    'balance',              v_balance,
    'new_items',            v_new_items
  );

  insert into public.collections
    (id, user_id, request_id, sensor_id, temperature_c, eco2_ppm, rssi, measured_at, points_earned, response)
  values
    (v_id, p_user_id, p_request_id, p_sensor_id, v_temp, p_eco2_ppm, p_rssi, p_measured_at, v_points, v_body);

  if v_points > 0 then
    insert into public.point_ledger (user_id, amount, reason, ref_id)
    values (p_user_id, v_points, 'COLLECT', v_id::text);
  end if;

  -- 전체 측정 기록: 같은 (센서, 측정 시각, 출처)는 한 번만 (두 사람이 같은 패킷을 올려도 1행)
  insert into public.sensor_readings (sensor_id, measured_at, source, temperature_c, eco2_ppm)
  values (p_sensor_id, p_measured_at, 'APP', v_temp, p_eco2_ppm)
  on conflict do nothing;

  -- 센서 최신값: 측정 시각이 더 최근일 때 바꾼다.
  -- 시각이 같고 저장된 값이 연구실 값(LAB)이면 앱 값으로 바꾼다. 같은 패킷이면 앱 값이 소수점까지 정확하다
  -- (연구실 값은 정수). 같은 시각의 앱 값끼리는 먼저 저장된 값을 그대로 둔다.
  insert into public.sensor_latest as sl (sensor_id, temperature_c, eco2_ppm, measured_at, source)
  values (p_sensor_id, v_temp, p_eco2_ppm, p_measured_at, 'APP')
  on conflict (sensor_id) do update
    set temperature_c = excluded.temperature_c,
        eco2_ppm      = excluded.eco2_ppm,
        measured_at   = excluded.measured_at,
        source        = excluded.source
    where sl.measured_at < excluded.measured_at
       or (sl.measured_at = excluded.measured_at and sl.source = 'LAB');

  return jsonb_build_object('status', 201, 'body', v_body);
end;
$$;

-- create or replace는 기존 권한을 유지하지만, 새로 만들어지는 경우에 대비해 다시 적는다
revoke execute on function public.fn_save_collection(uuid, uuid, text, numeric, integer, timestamptz, integer, text, numeric) from public, anon, authenticated;
grant execute on function public.fn_save_collection(uuid, uuid, text, numeric, integer, timestamptz, integer, text, numeric) to service_role;
