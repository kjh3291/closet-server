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

## 배포 후 할 일: 정기 작업 켜기
`supabase db push`로 마이그레이션을 적용하면 Supabase Cron에 작업 3개가 예약된다.
- `closet-expire-coupons` (C2 쿠폰 만료): 매일 한국 시간 00:05 — `20261203000400_cron_jobs.sql`
- `closet-cron-cleanup`: 실행 기록을 7일만 남기는 정리 작업 — 같은 파일
- `closet-sync` (C1 연구실 동기화): 매분 — `20261205000000_cron_sync.sql`

서버 주소와 비밀값은 **Vault**에서 읽으므로, Vercel 배포가 끝나면 Supabase 대시보드 SQL Editor에서 한 번만 넣는다.
넣기 전에는 작업이 아무것도 부르지 않고 넘어간다.

**C1은 Vercel Production에 `LAB_API_BASE_URL`이 있어야 동작한다** (연구실 최신값 조회 주소 전체, `LAB_API_KEY`는 필요 없음).
없으면 매분 실패로 기록된다(`sync_status.last_error`에 "LAB_API_BASE_URL 없음").
C1 결과는 `net._http_response`보다 `public.sync_status`로 본다. pg_net이 응답을 받을 때 `Error in the HTTP2 framing layer`가 남아도 서버 작업은 끝났을 수 있다.
단, 서버가 인증(401)이나 주소(404)에서 막히면 `sync_status`에 아무것도 남지 않는다. **`last_success_at`이 멈췄는데 `last_error`가 비어 있으면** `JOB_SECRET`이 Vault 값과 다르거나 서버 주소가 틀린 것이니 `net._http_response`의 `status_code`를 본다.

```sql
-- 값은 자리표시. 실제 값은 이 파일·채팅에 적지 않는다
select vault.create_secret('https://<배포 주소>', 'closet_server_url');
select vault.create_secret('<Vercel의 JOB_SECRET과 같은 값>', 'closet_job_secret');

-- 확인: C2는 하루 한 번이라 기다리지 말고 같은 호출을 직접 한 번 해 본다
select private.call_closet_job('/internal/jobs/expire-coupons');   -- 요청 번호가 나오면 큐에 들어간 것
-- 몇 초 뒤 status_code가 200이고 본문이 {"expired": n}이면 된다.
-- C1 응답이 매분 쌓이므로 최근 몇 건이 아니라 위에서 받은 요청 번호로 본다
select status_code, content, error_msg from net._http_response where id = <요청 번호>;
-- 예약 상태: closet-cron-cleanup, closet-expire-coupons, closet-sync 세 개
select jobname, schedule, active from cron.job order by jobname;
-- C1: last_success_at이 매분 바뀌면 정상
select last_success_at, last_failure_at, last_error, dropped from public.sync_status;
```
값을 바꿀 때는 `vault.update_secret((select id from vault.secrets where name = 'closet_job_secret'), '<새 값>')`.

## 협업 규칙
[closet-project/CONTRIBUTING.md](https://github.com/kjh3291/closet-project/blob/main/CONTRIBUTING.md)를 따른다.
`main`은 항상 배포 가능, 작업은 `feat/이슈번호-설명` 브랜치 → PR(리뷰 1명, Squash).
