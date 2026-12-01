// A10 포인트 내역 설명 문구. ref_id로 이름을 찾되 종류별로 한 번에 조회한다(행마다 조회하지 않는다).

import type { SupabaseClient } from "@supabase/supabase-js";
import { must, uniq } from "./query";

export type LedgerRow = {
  id: number | string;
  amount: number | string;
  reason: "COLLECT" | "FEEDBACK" | "REDEEM";
  ref_id: string | null;
  created_at: string;
};

/** 이름을 못 찾았을 때 쓰는 문구 */
const FALLBACK = { COLLECT: "센서 수집", FEEDBACK: "체감 피드백", REDEEM: "쿠폰 교환" } as const;

/**
 * 내역 행마다 한국어 설명을 만든다. 순서는 rows와 같다.
 *   COLLECT  → "<센서 이름> 센서 수집"  (collections.id → sensors.name)
 *   FEEDBACK → "체감 피드백"
 *   REDEEM   → "<품목 이름> 교환"       (coupons.id → rewards.name)
 */
export async function describeEntries(supabase: SupabaseClient, rows: LedgerRow[]): Promise<string[]> {
  const refsOf = (reason: LedgerRow["reason"]) =>
    uniq(rows.filter((r) => r.reason === reason && r.ref_id !== null).map((r) => r.ref_id as string));
  const collectIds = refsOf("COLLECT");
  const couponIds = refsOf("REDEEM");

  const [sensorNameByCollection, rewardNameByCoupon] = await Promise.all([
    lookupCollections(supabase, collectIds),
    lookupCoupons(supabase, couponIds),
  ]);

  return rows.map((r) => {
    if (r.reason === "COLLECT") {
      const name = r.ref_id === null ? undefined : sensorNameByCollection.get(r.ref_id);
      return name === undefined ? FALLBACK.COLLECT : `${name} 센서 수집`;
    }
    if (r.reason === "REDEEM") {
      const name = r.ref_id === null ? undefined : rewardNameByCoupon.get(r.ref_id);
      return name === undefined ? FALLBACK.REDEEM : `${name} 교환`;
    }
    return FALLBACK.FEEDBACK;
  });
}

/** 수집 id → 센서 이름 (조회 2번) */
async function lookupCollections(supabase: SupabaseClient, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const cols = must(
    await supabase.from("collections").select("id, sensor_id").in("id", ids),
    "A10 collections",
    [] as { id: string; sensor_id: string }[],
  );
  const sensorIds = uniq(cols.map((c) => c.sensor_id));
  if (sensorIds.length === 0) return new Map();
  const sensors = must(
    await supabase.from("sensors").select("id, name").in("id", sensorIds),
    "A10 sensors",
    [] as { id: string; name: string }[],
  );
  const nameById = new Map(sensors.map((s) => [s.id, s.name]));
  const out = new Map<string, string>();
  for (const c of cols) {
    const name = nameById.get(c.sensor_id);
    if (name !== undefined) out.set(c.id, name);
  }
  return out;
}

/** 쿠폰 id → 품목 이름 (조회 2번) */
async function lookupCoupons(supabase: SupabaseClient, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const coupons = must(
    await supabase.from("coupons").select("id, reward_id").in("id", ids),
    "A10 coupons",
    [] as { id: string; reward_id: number | string }[],
  );
  const rewardNames = await rewardNamesById(supabase, coupons.map((c) => Number(c.reward_id)));
  const out = new Map<string, string>();
  for (const c of coupons) {
    const name = rewardNames.get(Number(c.reward_id));
    if (name !== undefined) out.set(c.id, name);
  }
  return out;
}

/** 품목 id → 이름 (A10·A13 공용). 판매 중지된 품목도 이름은 보여준다 */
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
