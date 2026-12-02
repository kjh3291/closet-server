-- C1 연구실 동기화 저장 함수 (openapi C1 /internal/jobs/sync)
--
-- 왜 DB 함수인가: 라우트에서 "최신값 읽기 → 비교 → 쓰기"를 하면 그 사이에 앱 수집(A6 fn_save_collection)이
-- 더 최신 값을 넣었을 때 오래된 연구실 값으로 덮을 수 있다. 비교와 쓰기를 한 문장
-- (on conflict ... do update ... where 더 최근일 때만)으로 묶어 그 틈을 없앤다.
--
-- 입력: [{"sensor_id", "temperature_c", "eco2_ppm"(null 가능), "measured_at"}, ...]
--   · 범위·0값·오래된 값 거르기는 호출 전에 끝낸다(라우트·src/sync). 여기서는 센서 확인과 저장만 한다
--   · 등록되지 않았거나 운영 중이 아닌(active=false) 센서는 건너뛰고 unknown으로 센다
-- 반환: {"inserted": sensor_readings에 새로 들어간 행 수, "unknown": 건너뛴 입력 수}
--   (다른 fn_ 함수와 달리 HTTP 응답이 아니라 정기 작업 내부 결과라 {"status","body"} 모양이 아니다)
--
-- 공통 규칙은 20261202000000_functions.sql과 같다: security invoker, search_path = '', 이름에 public. 을 붙인다.

create function public.fn_save_lab_readings(p_readings jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_known    integer;
  v_inserted integer;
begin
  if p_readings is null or jsonb_typeof(p_readings) <> 'array' then
    raise exception 'p_readings는 JSON 배열이어야 합니다' using errcode = '22023';
  end if;

  -- 한 문장(데이터 변경 CTE)으로 처리한다. 임시 표를 쓰지 않아 TEMP 권한이 필요 없다.
  with input as (
    -- 운영 중인 센서 값만 남긴다
    select r.sensor_id, r.temperature_c::numeric(5, 2) as temperature_c, r.eco2_ppm, r.measured_at
    from jsonb_to_recordset(p_readings)
           as r(sensor_id text, temperature_c numeric, eco2_ppm integer, measured_at timestamptz)
    join public.sensors s on s.id = r.sensor_id and s.active
  ),
  ins as (
    -- 전체 측정 기록: 같은 (센서, 측정 시각, 출처)는 한 번만. 묶음 안의 중복도 여기서 걸러진다
    insert into public.sensor_readings (sensor_id, measured_at, source, temperature_c, eco2_ppm)
    select distinct on (sensor_id, measured_at) sensor_id, measured_at, 'LAB', temperature_c, eco2_ppm
    from input
    order by sensor_id, measured_at
    on conflict do nothing
    returning 1
  ),
  latest as (
    -- 센서 최신값: 센서마다 이번 묶음에서 가장 늦은 측정 하나만 골라(한 문장에서 같은 행을 두 번 못 바꾼다),
    -- 저장된 값보다 측정 시각이 더 최근일 때만 바꾼다. 앱 값(APP)이 더 최근이면 그대로 둔다.
    -- 비교와 쓰기가 한 문장이라 A6가 그 사이에 끼어들 틈이 없다. sensor_id 순서로 잠가 다른 묶음과 순서를 맞춘다.
    insert into public.sensor_latest as sl (sensor_id, temperature_c, eco2_ppm, measured_at, source)
    select distinct on (sensor_id) sensor_id, temperature_c, eco2_ppm, measured_at, 'LAB'
    from input
    order by sensor_id, measured_at desc
    on conflict (sensor_id) do update
      set temperature_c = excluded.temperature_c,
          eco2_ppm      = excluded.eco2_ppm,
          measured_at   = excluded.measured_at,
          source        = excluded.source
      where sl.measured_at < excluded.measured_at
    returning 1
  )
  select (select count(*) from input), (select count(*) from ins)
  into v_known, v_inserted;

  return jsonb_build_object('inserted', v_inserted, 'unknown', jsonb_array_length(p_readings) - v_known);
end;
$$;

-- 실행 권한: API 서버(service_role)만
revoke execute on function public.fn_save_lab_readings(jsonb) from public, anon, authenticated;
grant execute on function public.fn_save_lab_readings(jsonb) to service_role;
