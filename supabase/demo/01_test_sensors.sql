-- 시험 센서 등록 (12/6 실기기 점검용). 마이그레이션이 아니라 자동으로 실행되지 않는다.
-- 사용: Supabase 대시보드 SQL Editor에 붙여 넣고 값을 채운 뒤 실행. 다시 실행하면 같은 ID의 이름·좌표만 바뀐다.
--
-- TODO(경원): 실제 시험 센서의 ID(S+숫자, 예: S12)·표시 이름·건물·좌표로 바꾼다.
--             앱 BLE 디코더가 내보내는 센서 ID와 같아야 A6가 404 UNKNOWN_SENSOR를 내지 않는다.

insert into public.sensors (id, name, building, lat, lng, active) values
  ('S901', '시험 센서 1 (TODO 이름)', 'TODO 건물', 36.6283, 127.4562, true),   -- TODO(경원)
  ('S902', '시험 센서 2 (TODO 이름)', 'TODO 건물', 36.6290, 127.4570, true),   -- TODO(경원)
  ('S903', '시험 센서 3 (TODO 이름)', 'TODO 건물', 36.6275, 127.4550, true)    -- TODO(경원)
on conflict (id) do update
  set name = excluded.name, building = excluded.building,
      lat = excluded.lat, lng = excluded.lng, active = excluded.active;

-- 확인
select id, name, building, lat, lng, active from public.sensors where id in ('S901', 'S902', 'S903') order by id;
