// 포인트 내역 한 줄 설명(PointEntry.description) 만들기 — B3용.
//   COLLECT  "<센서 이름> 센서 수집"   (ref_id = collections.id → sensor_id → sensors.name)
//   FEEDBACK "체감 피드백"
//   REDEEM   "<품목 이름> 교환"        (ref_id = coupons.id → reward_id → rewards.name)
// 행마다 묻지 않고 종류별로 한꺼번에 찾는다(쿼리 4번 이내 + 긴 목록은 나눠서).
//
// 중복 주의: A10(GET /v1/points)도 같은 설명을 만든다(다른 담당이 따로 구현 중).
// 두 구현이 합쳐지면 이 파일 하나만 남긴다.

import type { SupabaseClient } from "@supabase/supabase-js";
import { chunks, unwrap } from "./query";

export type LedgerRow = {
  id: number;
  amount: number;
  reason: "COLLECT" | "FEEDBACK" | "REDEEM";
  ref_id: string | null;
  created_at: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 참조가 지워졌거나 비어 있을 때 쓰는 설명 */
export const FALLBACK = {
  COLLECT: "센서 수집",
  FEEDBACK: "체감 피드백",
  REDEEM: "쿠폰 교환",
} as const;

export function collectText(sensorName: string | undefined): string {
  return sensorName ? `${sensorName} 센서 수집` : FALLBACK.COLLECT;
}

export function redeemText(rewardName: string | undefined): string {
  return rewardName ? `${rewardName} 교환` : FALLBACK.REDEEM;
}

/** id → 이름 맵을 .in()으로 나눠 읽어 만든다 */
async function lookup(
  supabase: SupabaseClient,
  table: string,
  keyCol: string,
  valCol: string,
  keys: readonly (string | number)[],
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  for (const part of chunks([...new Set(keys)])) {
    const rows = unwrap(
      await supabase.from(table).select(`${keyCol}, ${valCol}`).in(keyCol, part),
      `pointDescription:${table}`,
    ) as unknown as Record<string, unknown>[];
    for (const r of rows) map.set(String(r[keyCol]), String(r[valCol]));
  }
  return map;
}

/** 내역 행마다 설명을 붙여 같은 순서로 돌려준다 */
export async function describeLedger(supabase: SupabaseClient, rows: readonly LedgerRow[]): Promise<string[]> {
  // ref_id는 text 열이고 collections.id·coupons.id는 uuid다. uuid가 아닌 값을 .in()에 넣으면 DB 오류가 나므로 거른다
  const refsOf = (reason: LedgerRow["reason"]) =>
    rows.filter((r) => r.reason === reason && r.ref_id !== null && UUID.test(r.ref_id)).map((r) => r.ref_id!);
  const collectRefs = refsOf("COLLECT");
  const redeemRefs = refsOf("REDEEM");

  // 수집 id → 센서 id → 센서 이름
  const collectionSensor = collectRefs.length ? await lookup(supabase, "collections", "id", "sensor_id", collectRefs) : new Map<string, string>();
  const sensorName = collectionSensor.size
    ? await lookup(supabase, "sensors", "id", "name", [...collectionSensor.values()])
    : new Map<string, string>();

  // 쿠폰 id → 품목 id → 품목 이름
  const couponReward = redeemRefs.length ? await lookup(supabase, "coupons", "id", "reward_id", redeemRefs) : new Map<string, string>();
  const rewardName = couponReward.size
    ? await lookup(supabase, "rewards", "id", "name", [...couponReward.values()])
    : new Map<string, string>();

  return rows.map((r) => {
    if (r.reason === "FEEDBACK") return FALLBACK.FEEDBACK;
    if (r.reason === "COLLECT") {
      const sid = r.ref_id ? collectionSensor.get(r.ref_id) : undefined;
      return collectText(sid ? sensorName.get(sid) : undefined);
    }
    const rid = r.ref_id ? couponReward.get(r.ref_id) : undefined;
    return redeemText(rid ? rewardName.get(rid) : undefined);
  });
}
