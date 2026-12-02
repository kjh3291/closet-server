// C1 POST /internal/jobs/sync — 연구실 데이터 동기화 (FR-05). Supabase Cron이 1분마다 호출

import { db } from "@/lib/db";
import { handle, json } from "@/lib/errors";
import { requireJob } from "@/lib/job";
import { defaultSyncAdapter } from "@/lib/jobs/sync-adapter";
import { runSync } from "@/lib/jobs/sync-job";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handle(async (req: Request) => {
  requireJob(req);
  // 실패하면 runSync가 sync_status에 기록하고 던지고, handle()이 500 INTERNAL(Error 형식)로 바꾼다
  return json(200, await runSync(defaultSyncAdapter, db()));
});
