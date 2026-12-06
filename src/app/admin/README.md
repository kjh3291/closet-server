# 관리자 웹 (M1~M7)

주소: `/admin` (배포: https://closet-server.vercel.app/admin). 관리자 계정으로 로그인한다.
설계: 통합 설계 문서 6.2, 요구사항 FR-14~18·20. API: `closet-project/api/openapi.yaml` B1~B13.

## 화면과 파일

| 화면 | 주소 | 파일 | API |
|---|---|---|---|
| 홈 (요약 카드) | `/admin` | `(main)/page.tsx` | B1·B2·B4·B7·B10 |
| M1 로그인 | `/admin/login` | `login/page.tsx` | Supabase Auth |
| M2 센서 상태 | `/admin/sensors` | `(main)/sensors/page.tsx` | B1 |
| M3 사용자·포인트 | `/admin/users`, `/admin/users/{id}` (포인트·쿠폰 지급) | `(main)/users/…` | B2·B3·B12·B13 |
| M4 쿠폰 품목 | `/admin/rewards` | `(main)/rewards/page.tsx` | B4·B5·B6 |
| M5 통계 | `/admin/stats` | `(main)/stats/page.tsx` | B7 |
| M6 판단 기준 | `/admin/rules` | `(main)/rules/page.tsx` | B8·B9 |
| M7 요청 검토 | `/admin/requests` | `(main)/requests/page.tsx` | B10·B11 |

- `(main)`은 주소에 나타나지 않는 묶음 폴더다. 이 안의 화면은 상단 메뉴(`_components/AdminShell.tsx`)로 감싸진다.
- `_lib/`: API 호출(`api.ts`), 응답 타입(`types.ts`), 표시 변환(`format.ts`, 테스트 `tests/unit/admin-web-format.test.ts`)
- 수정(M4·M6)은 [수정] 버튼 → 입력 창. 바뀐 항목만 PATCH로 보낸다. 승인·반려(M7)도 확인 창을 거친다.

## 디자인을 바꿀 때 (디자이너)

**`admin.css` 한 파일만 고치면 된다.** 화면 코드(`*.tsx`)에는 모양 코드가 없고 아래 클래스 이름만 있다.

- 색·글꼴·간격·모서리: 파일 맨 위 `:root`의 `--admin-*` 변수
- 클래스 이름을 바꾸거나 새 클래스·요소가 필요하면 PR에 적어 주면 화면 코드를 맞춘다

| 영역 | 클래스 |
|---|---|
| 전체 | `admin-body`, `admin-loading`, `empty` |
| 상단 메뉴 | `admin-shell`, `admin-header`, `admin-brand`, `admin-nav`, `admin-nav-link`(현재 화면은 `[aria-current="page"]`), `admin-account`, `admin-account-email`, `admin-main` |
| 화면 제목 | `page-header`, `page-title`, `page-description`, `page-actions`, `section-title` |
| 홈 카드 | `summary-grid`, `summary-card`, `summary-card-label`, `summary-card-value`, `summary-card-detail`, `summary-card-highlight`(검토 대기 있을 때) |
| 요약 숫자 줄 | `stat-list` (`<dl>`: `dt` 이름, `dd` 값) |
| 표 | `table-wrap`, `admin-table`, `num`(숫자 칸), `actions`(버튼 칸), `row-inactive`(판매 중지·사용 안 함), `plus`/`minus`(포인트 증감) |
| 배지 | `badge` + `badge-fresh` / `badge-stale` / `badge-no_data`(센서 상태), `badge-on` / `badge-off`(판매·사용), `badge-test`, `badge-pending` |
| 버튼 | `btn`, `btn-primary`, `btn-danger`, `btn-block`, `link-button` |
| 입력 | `field`, `field-label`, `field-hint`, `field-inline`(체크박스 줄), `input`, `filter-bar`(통계 기간) |
| 안내 | `notice`, `notice-error`, `notice-success` |
| 입력 창 | `dialog`(+ `::backdrop`), `dialog-title`, `dialog-summary`, `dialog-actions` |
| 로그인 | `login`, `login-card` |

## 로컬 실행

`.env.local`에 `.env.example`의 값을 채우고(`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` 포함) `npm run dev` → http://localhost:3000/admin
관리자 계정 정보는 레포·이슈·PR에 적지 않는다.
