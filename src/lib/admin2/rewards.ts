// B4~B6 쿠폰 품목 도우미

import type { SupabaseClient } from "@supabase/supabase-js";
import { checkError, fetchAll, num } from "./query";

export const REWARD_COLUMNS = "id, name, cost, stock, valid_days, active";

export type RewardRow = { id: number; name: string; cost: number; stock: number; valid_days: number; active: boolean };

/** openapi AdminReward. 명세에 없는 필드는 넣지 않는다 */
export type AdminReward = RewardRow & { issued_count: number };

export function toAdminReward(r: RewardRow, issuedCount: number): AdminReward {
  return {
    id: num(r.id),
    name: r.name,
    cost: num(r.cost),
    stock: num(r.stock),
    valid_days: num(r.valid_days),
    active: r.active,
    issued_count: issuedCount,
  };
}

/** 품목별 발급 쿠폰 수(만료 포함 — 지금까지 나간 장수). 쿠폰을 한 번에 모아 센다 */
export async function issuedCounts(supabase: SupabaseClient): Promise<Map<number, number>> {
  const rows = await fetchAll<{ reward_id: number }>(
    (from, to) => supabase.from("coupons").select("reward_id").order("id").range(from, to),
    "issuedCounts",
  );
  const map = new Map<number, number>();
  for (const r of rows) map.set(num(r.reward_id), (map.get(num(r.reward_id)) ?? 0) + 1);
  return map;
}

/** 한 품목의 발급 쿠폰 수 */
export async function issuedCountOf(supabase: SupabaseClient, rewardId: number): Promise<number> {
  const res = await supabase.from("coupons").select("id", { count: "exact", head: true }).eq("reward_id", rewardId);
  checkError(res, "issuedCountOf");
  return res.count ?? 0;
}
