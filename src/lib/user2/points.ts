// 품목 이름 조회(A13). 포인트 내역 설명은 src/lib/point-history.ts

import type { SupabaseClient } from "@supabase/supabase-js";
import { must, uniq } from "./query";

/** 품목 id → 이름 (A13). 판매 중지된 품목도 이름은 보여준다 */
export async function rewardNamesById(supabase: SupabaseClient, ids: number[]): Promise<Map<number, string>> {
  const unique = uniq(ids);
  if (unique.length === 0) return new Map();
  const rewards = must(
    await supabase.from("rewards").select("id, name").in("id", unique),
    "rewards",
    [] as { id: number | string; name: string }[],
  );
  return new Map(rewards.map((r) => [Number(r.id), r.name]));
}
