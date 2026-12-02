-- 시험 센서 등록 (12/6 실기기 점검용). 마이그레이션이 아니라 자동으로 실행되지 않는다.
-- 사용: Supabase 대시보드 SQL Editor에 붙여 넣고 값을 채운 뒤 실행. 다시 실행하면 같은 ID의 이름·좌표만 바뀐다.
--
-- TODO(경원): 실제 시험 센서의 ID(S+숫자, 예: S12)·표시 이름·건물·좌표로 바꾼다.
--             앱 BLE 디코더가 내보내는 센서 ID와 같아야 A6가 404 UNKNOWN_SENSOR를 내지 않는다.

insert into public.sensors (id, name, building, lat, lng, active) values
  -- 12/2 경원님 요청: A6 먼저 확인할 시험 센서. 좌표는 임시(openapi 예시 위치) — 실제 위치를 받으면 바꾼다
  ('S901', '테스트 센서 1', NULL, 36.6283, 127.4562, true)
  -- 실제 BLE 센서 ID는 패킷 확인 후 경원님이 공유 → 아래 형식으로 추가
  -- ,('S12', '표시 이름', '건물', 위도, 경도, true)
on conflict (id) do update
  set name = excluded.name, building = excluded.building,
      lat = excluded.lat, lng = excluded.lng, active = excluded.active;

-- 확인
select id, name, building, lat, lng, active from public.sensors where id = 'S901' order by id;
