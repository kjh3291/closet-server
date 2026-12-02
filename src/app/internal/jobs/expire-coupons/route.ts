// C2 POST /internal/jobs/expire-coupons — 유효기간 지난 쿠폰 만료 처리 (FR-12). 매일 실행
// 여러 번 불러도 결과가 같다(이미 EXPIRED인 쿠폰은 다시 세지 않는다).

import { db } from "@/lib/db";
import { handle, json } from "@/lib/errors";
import { requireJob } from "@/lib/job";
import { checkError } from "@/lib/admin2/query";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handle(async (req: Request) => {
  requireJob(req);
  const res = await db()
    .from("coupons")
    .update({ status: "EXPIRED" }, { count: "exact" })
    .eq("status", "ISSUED")
    .lt("expires_at", new Date().toISOString());
  checkError(res, "C2 coupons");
  return json(200, { expired: res.count ?? 0 });
});
