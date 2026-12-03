-- 초기 데이터: 개발·시연용 (담당: 박성호)
-- 테이블은 supabase/migrations/ 에서 만든다. Supabase 화면에서 직접 고치지 않는다.
-- 로컬 `supabase db reset`에서만 자동 실행되고 `supabase db push`는 이 파일을 넣지 않는다.
-- 그래서 서비스에 꼭 필요한 데이터는 마이그레이션에서 넣는다:
--   맞춤 요청 기준(request_rules)·동기화 상태(sync_status) → 20261201000000_init.sql
--   의복 22벌(clothes)·쿠폰 품목(rewards) → 20261203000200_clothes_rewards.sql

-- TODO: 센서 34곳 이름·좌표, 실제 패킷 번호 → S?? 변환 [팀 확인: 오경원·연구실]
-- TODO: 테스트 계정 — 토큰 해시 방식(src/lib) 확정 후 추가

-- 의복 22벌과 쿠폰 품목(학생식당 아침밥)은 여기 없다 → supabase/migrations/20261203000200_clothes_rewards.sql
-- (db push가 seed를 넣지 않아 원격에 빠지므로 마이그레이션으로 옮겼다)
