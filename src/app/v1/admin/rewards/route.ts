// B4 GET /v1/admin/rewards — 쿠폰 품목 전체(판매 중지 포함)와 발급 수 (FR-17)
// B5 POST /v1/admin/rewards — 품목 추가 → 201 AdminReward

import { requireAdmin } from "@/lib/admin";
import { db } from "@/lib/db";
import { handle, json } from "@/lib/errors";
import { parseBody, rewardCreateBody } from "@/lib/validate";
import { unwrap } from "@/lib/admin2/query";
import { issuedCounts, REWARD_COLUMNS, toAdminReward, type RewardRow } from "@/lib/admin2/rewards";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async (req: Request) => {
  await requireAdmin(req);
  const supabase = db();
  const [rewardsRes, counts] = await Promise.all([
    supabase.from("rewards").select(REWARD_COLUMNS).order("id"),
    issuedCounts(supabase),
  ]);
  const rewards = unwrap(rewardsRes, "B4 rewards") as RewardRow[];
  return json(200, { rewards: rewards.map((r) => toAdminReward(r, counts.get(Number(r.id)) ?? 0)) });
});

export const POST = handle(async (req: Request) => {
  await requireAdmin(req);
  const input = await parseBody(req, rewardCreateBody);
  const res = await db().from("rewards").insert(input).select(REWARD_COLUMNS).single();
  const row = unwrap(res, "B5 rewards insert") as RewardRow;
  // 새 품목이므로 발급 수는 0
  return json(201, toAdminReward(row, 0));
});
