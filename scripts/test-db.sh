#!/usr/bin/env bash
# DB 함수 SQL 테스트: 버리는 Postgres 17 컨테이너에 마이그레이션·seed를 넣고 supabase/tests/*.sql을 돌린다.
# Supabase의 역할(anon·authenticated·service_role)과 "새 객체에 기본 권한을 다 주는" 최악의 경우를 흉내 낸다.
# 하나라도 실패하면 0이 아닌 코드로 끝난다. 컨테이너는 항상 지운다.
#
# 사용: scripts/test-db.sh   (Docker 필요, postgres:17 이미지)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
IMAGE="${TEST_DB_IMAGE:-postgres:17}"
NAME="closet-test-db-$$"
READY_TIMEOUT=60   # 준비 대기 최대 초

cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; }
trap cleanup EXIT

# 문장 하나가 30초, 잠금 대기가 10초를 넘으면 실패로 끝낸다 (무한 대기 방지)
PGOPT="-c statement_timeout=30s -c lock_timeout=10s"

# 표준 입력의 SQL을 postgres(슈퍼유저)로 실행
psql_super() {
  docker exec -i -e PGOPTIONS="$PGOPT" "$NAME" \
    psql -X -q -v ON_ERROR_STOP=1 -U postgres -d postgres "$@"
}

echo "▶ 컨테이너 시작 ($IMAGE)"
docker run -d --name "$NAME" -e POSTGRES_HOST_AUTH_METHOD=trust "$IMAGE" >/dev/null

# 초기화 중에는 유닉스 소켓만 여는 임시 서버가 떴다 꺼지므로 TCP(127.0.0.1)로 준비 여부를 본다
ready=0
for _ in $(seq 1 "$READY_TIMEOUT"); do
  if docker exec "$NAME" pg_isready -h 127.0.0.1 -U postgres -q >/dev/null 2>&1; then
    ready=1; break
  fi
  sleep 1
done
if [ "$ready" -ne 1 ]; then
  echo "✗ ${READY_TIMEOUT}초 안에 DB가 준비되지 않았습니다" >&2
  docker logs "$NAME" 2>&1 | tail -20 >&2
  exit 1
fi

echo "▶ Supabase 역할 흉내"
psql_super <<'SQL'
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
grant usage on schema public to anon, authenticated, service_role;
-- 최악의 경우: 새 테이블·함수에 세 역할 모두 권한이 자동으로 붙는다
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
SQL

echo "▶ 마이그레이션"
for f in "$ROOT"/supabase/migrations/*.sql; do
  echo "  - $(basename "$f")"
  psql_super < "$f"
done

if [ -f "$ROOT/supabase/seed.sql" ]; then
  echo "▶ seed"
  psql_super < "$ROOT/supabase/seed.sql"
fi

failed=0

echo "▶ SQL 테스트 (service_role로 실행)"
for f in "$ROOT"/supabase/tests/*.sql; do
  echo "── $(basename "$f")"
  if ! { echo "set role service_role;"; cat "$f"; } | psql_super -t -A; then
    failed=1
  fi
done

# 동시 요청 직렬화: 세션 A가 수집 후 2초 동안 커밋하지 않는 사이 세션 B가 같은 사용자·같은 센서로 수집한다.
# 사용자 행 잠금이 있으면 B는 A의 커밋을 기다렸다가 0P(SAME_SENSOR_WITHIN_HOUR)를 받는다.
echo "── 동시 요청 직렬화"
uid=$(psql_super -t -A <<'SQL'
set role service_role;
insert into public.sensors (id, name, lat, lng) values ('S990', '동시성 센서', 36.6, 127.4);
select (public.fn_create_user('concurrency-token')->'body'->>'user_id');
SQL
)
uid=$(echo "$uid" | tail -1)

psql_super -t -A >/dev/null <<SQL &
set role service_role;
begin;
select public.fn_save_collection('$uid', gen_random_uuid(), 'S990', 3.1, 600, now(), -60, 'B3', 1.6);
select pg_sleep(2);
commit;
SQL
pid_a=$!

sleep 0.5
start=$(date +%s)
res_b=$(psql_super -t -A <<SQL
set role service_role;
select public.fn_save_collection('$uid', gen_random_uuid(), 'S990', 3.1, 600, now(), -60, 'B3', 1.6)->'body'->>'points_reason';
SQL
)
end=$(date +%s)
wait "$pid_a" || failed=1
res_b=$(echo "$res_b" | tail -1)
waited=$((end - start))
if [ "$res_b" = "SAME_SENSOR_WITHIN_HOUR" ] && [ "$waited" -ge 1 ]; then
  echo "PASS concurrency_same_user_serialized (B=$res_b, 대기 ${waited}s)"
else
  echo "FAIL concurrency_same_user_serialized (B=$res_b, 대기 ${waited}s)"
  failed=1
fi

if [ "$failed" -ne 0 ]; then
  echo "✗ DB 테스트 실패"
  exit 1
fi
echo "✓ DB 테스트 모두 통과"
