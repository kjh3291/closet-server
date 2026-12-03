# closet-server

캠퍼스 옷장 API 서버 + 관리자 웹 (Next.js·TypeScript, Supabase, Vercel 배포)
API 명세 기준: [`closet-project/api/openapi.yaml`](https://github.com/kjh3291/closet-project/blob/main/api/openapi.yaml)

## 구조와 담당
| 경로 | 내용 | 담당 |
|---|---|---|
| `src/app/v1/` | 사용자·관리자 API (Route Handler) | 박성호 |
| `src/app/internal/jobs/` | 정기 작업 입구 (동기화 1분, 쿠폰 만료 매일) | 박성호 |
| `src/app/admin/` | 관리자 화면 M1~M5 (로그인, 센서, 사용자·포인트, 쿠폰 품목, 통계) | 김재하 |
| `src/recommend/` | 구간 판정, 체감 보정, 의복 선택 (순수 함수) | 서종혁 |
| `src/sync/` | 연구실 서버 조회, 전처리 | 서종혁 |
| `src/lib/` | 인증, DB 연결, 공통 에러 | 박성호 |
| `data/clothes.json` | 의복 ID·스타일·구간 (앱 이미지 파일명과 같음). DB에는 마이그레이션 `20261203000200_clothes_rewards.sql`로 들어간다 — json을 고치면 새 마이그레이션도 만든다 | 서종혁 |
| `supabase/migrations/` | 테이블, DB 함수 6개 (`fn_create_user`, `fn_save_collection`, `fn_feedback`, `fn_redeem`, `fn_request`, `fn_review_request`), 서비스에 꼭 필요한 데이터(의복 22벌, 쿠폰 품목, 맞춤 요청 기준) | 박성호 |
| `supabase/seed.sql` | 로컬 개발용 데이터 (센서 34곳, 테스트 계정). `db push`는 넣지 않는다 | 박성호 |
| `tests/` | 추천·검증·중복 적립 테스트 | 박성호·서종혁 |

## 지켜야 할 것
- 관리자 화면(`/admin`)과 관리자 API(`/v1/admin/*`) **양쪽 모두** 권한 검사. 화면도 관리자 API를 거쳐 데이터를 읽는다
- 포인트·수량처럼 두 번 처리되면 안 되는 일은 DB 함수 하나로 만들고 API는 `rpc`로 한 번 부른다
- DB는 `supabase/migrations/`의 SQL로만 바꾼다
- `/internal/jobs/*`는 `Authorization: Bearer {JOB_SECRET}` 헤더가 맞아야 실행
- 시간은 UTC로 저장, 하루 한도는 한국 시간 기준
- 비밀키는 커밋 금지. 키 이름만 `.env.example`에

## 시작하기
Node 24, Docker(DB 테스트용)가 필요하다.
```bash
npm ci                        # package-lock.json 그대로 설치
cp .env.example .env.local    # 값 채우기 (이름 설명은 파일 안 주석)
npm run dev                   # http://localhost:3000
```

| 명령 | 하는 일 |
|---|---|
| `npm test` | 단위 테스트 (vitest, `tests/unit/`) |
| `npm run test:db` | DB 함수 SQL 테스트 (Docker로 Postgres 17을 띄워 `supabase/tests/` 실행) |
| `npm run typecheck` · `npm run lint` | 타입 검사 · ESLint |
| `npm run build` | 배포용 빌드 |

PR마다 GitHub Actions(`.github/workflows/ci.yml`)가 위 검사를 모두 돌린다.

## 협업 규칙
[closet-project/CONTRIBUTING.md](https://github.com/kjh3291/closet-project/blob/main/CONTRIBUTING.md)를 따른다.
`main`은 항상 배포 가능, 작업은 `feat/이슈번호-설명` 브랜치 → PR(리뷰 1명, Squash).
