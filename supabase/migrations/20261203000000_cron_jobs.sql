-- 정기 작업 예약: Supabase Cron(pg_cron)이 pg_net으로 서버의 내부 작업 주소를 부른다.
--   closet-sync            매분                       POST {서버 주소}/internal/jobs/sync            (C1 연구실 동기화)
--   closet-expire-coupons  매일 한국 시간 00:05        POST {서버 주소}/internal/jobs/expire-coupons  (C2 쿠폰 만료)
--                          pg_cron은 UTC(GMT)로 돈다 → UTC 15:05 = 다음 날 한국 시간 00:05
--   closet-cron-cleanup    매일 UTC 15:30             cron.job_run_details를 7일만 남긴다(매분 작업이라 기록이 하루 1440줄씩 쌓인다)
--
-- 서버 주소와 JOB_SECRET은 이 파일에 쓰지 않고 Supabase Vault에서 읽는다. 배포 후 Vault에 두 값을 넣는다(README "배포 후 할 일").
--   closet_server_url    예: https://closet-server.vercel.app   (끝의 / 는 있어도 된다)
--   closet_job_secret    서버 환경 변수 JOB_SECRET과 같은 값
-- 값이 없으면 호출하지 않고 notice만 남긴다 → 배포 전·로컬에서도 작업이 실패로 쌓이지 않는다.
--
-- 근거(2026-12-02 확인):
--   https://supabase.com/docs/guides/cron/quickstart  같은 이름으로 cron.schedule을 다시 부르면 덮어쓴다(upsert), 실행 기록은 자동 정리되지 않는다
--   https://supabase.com/docs/guides/database/extensions/pg_net  pg_net은 extensions 스키마에 만든다, 요청은 비동기(net.http_request_queue → net._http_response)
--   https://supabase.com/docs/guides/functions/schedule-functions  비밀값은 Vault(vault.decrypted_secrets)에서 읽는다
--   https://supabase.com/changelog  2023-11-29 cron.job 표를 직접 insert·update 하지 못함 → cron.schedule/unschedule만 쓴다
--
-- 확장이 없는 일반 Postgres(CI의 scripts/test-db.sh)에서는 함수만 만들고 예약은 건너뛴다.

create schema if not exists private;
revoke all on schema private from public;

-- 내부 작업 한 건을 부른다. 요청 번호(net.http_post가 돌려주는 id)를, 부르지 않았으면 null을 돌려준다.
-- cron 작업은 예약한 역할(postgres)로 돈다. API 역할(anon·authenticated·service_role)은 부를 수 없다.
create or replace function private.call_closet_job(p_path text, p_timeout_ms integer default 30000)
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_url    text;
  v_secret text;
  v_id     bigint;
begin
  if to_regclass('vault.decrypted_secrets') is null or to_regnamespace('net') is null then
    raise notice 'call_closet_job(%): vault 또는 pg_net이 없어 건너뜀', p_path;
    return null;
  end if;

  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1' into v_url using 'closet_server_url';
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1' into v_secret using 'closet_job_secret';
  if coalesce(btrim(v_url), '') = '' or coalesce(btrim(v_secret), '') = '' then
    raise notice 'call_closet_job(%): Vault에 closet_server_url·closet_job_secret이 없어 건너뜀', p_path;
    return null;
  end if;

  -- net.http_post는 요청을 큐에 넣고 바로 돌아온다. timeout은 서버 응답을 기다려 기록하는 한도다
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := $4)'
    into v_id
    using rtrim(btrim(v_url), '/') || p_path,
          '{}'::jsonb,
          jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || btrim(v_secret)),
          p_timeout_ms;
  return v_id;
end;
$$;

revoke all on function private.call_closet_job(text, integer) from public;
do $$
begin
  -- Supabase에는 있고 일반 Postgres에는 없을 수 있는 역할들
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function private.call_closet_job(text, integer) from anon, authenticated, service_role;
  end if;
end $$;

do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron')
     or not exists (select 1 from pg_available_extensions where name = 'pg_net') then
    raise notice 'pg_cron 또는 pg_net이 없어 정기 작업 예약을 건너뜀 (로컬·CI용 일반 Postgres)';
    return;
  end if;

  create extension if not exists pg_cron;
  create schema if not exists extensions;
  create extension if not exists pg_net with schema extensions;

  -- 같은 이름이면 덮어쓰므로 다시 실행해도 작업은 3개다
  perform cron.schedule('closet-sync', '* * * * *',
    $job$ select private.call_closet_job('/internal/jobs/sync', 30000) $job$);
  perform cron.schedule('closet-expire-coupons', '5 15 * * *',
    $job$ select private.call_closet_job('/internal/jobs/expire-coupons', 30000) $job$);
  perform cron.schedule('closet-cron-cleanup', '30 15 * * *',
    $job$ delete from cron.job_run_details where end_time < now() - interval '7 days' $job$);
end $$;
