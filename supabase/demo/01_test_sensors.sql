-- 시험 센서 등록 (12/6 실기기 점검용). 마이그레이션이 아니라 자동으로 실행되지 않는다.
-- 사용: Supabase 대시보드 SQL Editor에 붙여 넣고 값을 채운 뒤 실행. 다시 실행하면 같은 ID의 이름·좌표만 바뀐다.
--
-- TODO(경원): 실제 시험 센서의 ID(S+숫자, 예: S12)·표시 이름·건물·좌표로 바꾼다.
--             앱 BLE 디코더가 내보내는 센서 ID와 같아야 A6가 404 UNKNOWN_SENSOR를 내지 않는다.

insert into public.sensors (id, name, building, lat, lng, active) values
  -- 12/2 경원님 요청: A6 먼저 확인할 시험 센서. 좌표는 임시(openapi 예시 위치) — 실제 위치를 받으면 바꾼다
  ('S901', '테스트 센서 1', NULL, 36.6283, 127.4562, true),
  -- 12/3 경원님 요청: 실제 연구실 센서(sensor 15). 좌표는 연구실 최신값 API 응답 값. 실제 서버에는 12/3 등록함
  ('S15', '사회과학대 입구', NULL, 36.62974, 127.456406, true)
  -- 다른 실제 센서도 같은 형식으로 추가: ,('S12', '표시 이름', '건물', 위도, 경도, true)
-- 이미 있는 센서는 바꾸지 않는다(운영 중 끈 센서를 다시 켜거나 건물 이름을 지우지 않게). 값을 바꿀 때는 관리자 화면에서
on conflict (id) do nothing;

-- 확인
select id, name, building, lat, lng, active from public.sensors where id in ('S901', 'S15') order by id;
