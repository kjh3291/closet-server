-- 초기 데이터: 센서, 의복, 쿠폰 품목 (담당: 박성호)
-- 테이블은 supabase/migrations/ 에서 만든다. Supabase 화면에서 직접 고치지 않는다.
-- 로컬 `supabase db reset`에서만 자동 실행된다. 원격에는 `supabase db push --include-seed`로 넣는다.
-- 맞춤 요청 기준(request_rules)과 동기화 상태(sync_status)는 서비스에 꼭 필요해 마이그레이션에서 넣는다.

-- TODO: 센서 34곳 이름·좌표, 실제 패킷 번호 → S?? 변환 [팀 확인: 오경원·연구실]
-- TODO: 테스트 계정 — 토큰 해시 방식(src/lib) 확정 후 추가

-- 의복: data/clothes.json 과 같게 유지한다 (담당: 서종혁)
-- TODO [팀 확인: 서종혁] 설계 3.5와 clothes.json이 다르다. clothes.json을 고치면 이 목록도 맞춘다.
--   · 설계: 22벌, 가입 지급 = 울 코트(coat_wool_01)·기본 니트·슬랙스·회색 목도리 / 현재 json: 6벌, coat_basic_01
--   · 설계: 상의·하의·소품 style = COMMON / 현재 json: CASUAL·MINIMAL
--   · 설계: 수집 보상 5회 숏패딩, 10회 니트 비니(beanie_knit_01), 20회 롱패딩(padding_long_01) / json: milestone 없음
--   아래는 json 그대로 넣되, json에 있는 숏패딩에만 설계의 milestone 5를 붙였다.
insert into public.clothes (id, name, slot, style, bands, is_default, milestone) values
  ('coat_basic_01',    '기본 코트',   'OUTER',  'MINIMAL', '{B3,B4}',       true,  null),
  ('knit_basic_01',    '기본 니트',   'TOP',    'CASUAL',  '{B1,B2,B3}',    true,  null),
  ('pants_slacks_01',  '슬랙스',      'BOTTOM', 'MINIMAL', '{B2,B3,B4,B5}', true,  null),
  ('scarf_gray_01',    '회색 목도리', 'ACC',    'CASUAL',  '{B1,B2,B3}',    true,  null),
  ('coat_wool_01',     '울 코트',     'OUTER',  'MINIMAL', '{B3,B4}',       false, null),
  ('padding_short_01', '숏패딩',      'OUTER',  'STREET',  '{B1,B2}',       false, 5);

-- 쿠폰 품목 (API 명세 A11·B6 예시)
insert into public.rewards (name, cost, stock, valid_days) values
  ('학생식당 아침밥', 1000, 50, 7);
