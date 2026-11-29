# closet-server

API 서버 + 관리자 웹 (Next.js, TypeScript, Supabase, Vercel 배포)
기존 `closet-server`와 `closet-admin`을 하나로 합친 레포입니다.

## 구조와 담당
| 경로 | 내용 | 담당 |
|---|---|---|
| `src/app/v1/` | 사용자·관리자 API (Route Handler) | 박성호 |
| `src/app/admin/` | 센서·사용자·쿠폰·통계 관리자 화면 | 김재하 |
| `src/recommend/` | 기온 구간 추천, 체감 보정 | 서종혁 |
| `src/sync/` | 연구실 서버 조회, 전처리 | 서종혁 |
| `src/lib/` | 인증, DB 연결, 공통 처리 | 박성호 |
| `supabase/` | DB 마이그레이션·초기 데이터 | 박성호 |

## 규칙
- API 명세는 `closet-project/api/openapi.yaml`이 기준. 구현이 바뀌면 명세부터 수정
- 관리자 화면(`/admin`)과 관리자 API(`/v1/admin/*`) **양쪽 모두** 권한 검사
- 서비스에서 실제 실행되는 추천·전처리 코드는 이 레포에만 둔다
- `.env*` 파일은 커밋 금지, 필요한 키 이름은 `.env.example`에 기록

## 시작하기
```bash
# 이 폴더에서 Next.js 초기화 (기존 파일 유지)
npx create-next-app@latest . --ts --app --src-dir --eslint
```

## 브랜치 전략
`main`(배포) ← `develop`(통합) ← `feature/<기능명>`
