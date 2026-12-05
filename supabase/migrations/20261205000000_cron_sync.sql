-- C1 연구실 동기화를 매분 예약한다 (20261203000400_cron_jobs.sql에서 미뤄 둔 작업).
--   closet-sync  매분  POST {서버 주소}/internal/jobs/sync  (C1 연구실 최신값 → sensor_latest·sensor_readings)
--
-- 켜기 전 확인(2026-12-05, 실서버):
--   #36(src/sync 연결) 병합 → Vercel Production에 LAB_API_BASE_URL 입력·Redeploy (LAB_API_KEY는 필요 없음)
--   → C1 직접 호출: sync_status.last_success_at 갱신, last_error 없음, S15가 source=LAB으로 sensor_latest에 저장됨
--   이 확인 직후 같은 예약을 SQL Editor에서 먼저 실행했다. 이 파일은 그 예약을 레포에 남기는 것이며,
--   cron.schedule은 같은 이름이면 덮어쓰므로 db push로 다시 실행돼도 작업은 하나다.
--
-- 참고: pg_net이 Vercel 응답을 받을 때 net._http_response에 "Error in the HTTP2 framing layer"가
--   남는 경우가 있다. 이때도 서버 작업은 끝나므로 성공 여부는 public.sync_status로 본다.
--
-- 서버 주소·JOB_SECRET은 Vault에서 읽는다(private.call_closet_job, 20261203000400_cron_jobs.sql).
-- 확장이 없는 일반 Postgres(CI의 scripts/test-db.sh)에서는 건너뛴다.

do $$
begin
  if to_regnamespace('cron') is null then
    raise notice 'pg_cron이 없어 C1 예약을 건너뜀 (로컬·CI용 일반 Postgres)';
    return;
  end if;

  perform cron.schedule('closet-sync', '* * * * *',
    $job$ select private.call_closet_job('/internal/jobs/sync', 30000) $job$);
end $$;
