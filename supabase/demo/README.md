# 시연 준비 스크립트

마이그레이션이 아니라서 `supabase db push`로 실행되지 않는다. 시연 전에 필요한 것만 직접 실행한다.

| 파일 | 하는 일 | 언제 |
|---|---|---|
| `01_test_sensors.sql` | 시험 센서 등록 (`TODO(경원)` 자리에 실제 센서 ID·이름·좌표) | 경원님이 시험 센서 ID를 주면 |
| `02_demo_collections.sql` | 시연 계정의 수집 기록이 4건이 되도록 모자란 만큼만 지난 날짜에 넣기(각각 적립, 하루 1건) → 시연 날 첫 수집이 5번째라 숏패딩 지급 장면이 나온다. 센서 확인용 수집이 이미 있어도 맞춰 주고, 0P 수집을 세는지(P8)와 관계없이 동작. 이미 5건 이상이면 넣지 않고 알린다 | 시연 전날 |
| `03_lab_sensors.sql` | 연구실 센서 27곳 등록 (ID·좌표는 12/5 연구실 API 응답, 이름은 임시 `센서 N` — `TODO(경원)` 실제 이름). 이미 있는 센서는 바꾸지 않는다 | 한 번 |

실행: 원격 DB 연결 문자열을 `DATABASE_URL`에 두고(채팅·파일에 적지 않는다)
```bash
psql "$DATABASE_URL" -f supabase/demo/01_test_sensors.sql
psql "$DATABASE_URL" -v user_id=<시연 사용자 uuid> -f supabase/demo/02_demo_collections.sql
```
시연 사용자는 앱에서 가입(A1)한 계정을 쓴다. user_id는 대시보드 Table Editor의 `users`에서 찾는다.

- `01`은 이미 등록된 센서를 바꾸지 않는다(새 센서만 넣는다).
- `02`의 `n`은 첫 보상 기준(지금 5회)보다 작아야 한다. 아니면 오류로 멈춘다.
- 시연 계정은 일반 계정(`is_test = false`)이라 관리자 통계(B7)에 지난 날짜 수집이 잡힌다. 시연이 끝나면 `is_test = true`로 바꿔 통계에서 뺀다.
