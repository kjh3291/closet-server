// A13 GET /v1/coupons — 내 쿠폰함(최신순). 만료 시각이 지났는데 아직 ISSUED인 쿠폰은
// 만료 정리 작업(C2)이 돌기 전이므로 EXPIRED로 보여준다(DB는 바꾸지 않는다).

import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { handle, json } from "@/lib/errors";
import { rewardNamesById } from "@/lib/user2/points";
import { must } from "@/lib/user2/query";
import { toIsoUtc } from "@/lib/time";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type CouponRow = {
  id: string;
  reward_id: number | string;
  code: string;
  status: "ISSUED" | "EXPIRED";
  expires_at: string;
  created_at: string;
};

export const GET = handle(async (req: Request) => {
  const user = await requireUser(req);
  const supabase = db();

  const rows = must(
    await supabase
      .from("coupons")
      .select("id, reward_id, code, status, expires_at, created_at")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false }),
    "A13 coupons",
    [] as CouponRow[],
  );
  const names = await rewardNamesById(supabase, rows.map((r) => Number(r.reward_id)));
  const now = Date.now();

  return json(200, {
    coupons: rows.map((r) => ({
      coupon_id: r.id,
      code: r.code,
      reward_name: names.get(Number(r.reward_id)) ?? "",
      status: r.status === "ISSUED" && new Date(r.expires_at).getTime() < now ? "EXPIRED" : r.status,
      expires_at: toIsoUtc(r.expires_at),
      created_at: toIsoUtc(r.created_at),
    })),
  });
});
