// 포인트 내역 한 줄(openapi PointEntry) 만들기 — A10(GET /v1/points)과 B3(GET /v1/admin/users/{id}/points)가 함께 쓴다.
//   COLLECT  "<센서 이름> 센서 수집"   (ref_id = collections.id → sensor_id → sensors.name)
//   FEEDBACK "체감 피드백"
//   REDEEM   "<품목 이름> 교환"        (ref_id = coupons.id → reward_id → rewards.name)
//   ADMIN    "운영자 지급 · <사유>"     (ref_id = admin_grants.id → note) (#47)
// 행마다 묻지 않고 종류별로 한꺼번에 찾는다(표마다 한 번, 긴 목록은 나눠서).

import type { SupabaseClient } from "@supabase/supabase-js";
import { num } from "@/lib/admin2/query";
import { ApiError } from "@/lib/errors";
import { toIsoUtc } from "@/lib/time";

export type LedgerRow = {
  id: number | string;
  amount: number | string;
  reason: "COLLECT" | "FEEDBACK" | "REDEEM" | "ADMIN";
  ref_id: string | null;
  created_at: string;
};

/** openapi components/schemas/PointEntry */
export type PointEntry = {
  id: number;
  amount: number;
  reason: LedgerRow["reason"];
  description: string;
  ref_id: string | null;
  created_at: string;
};

/** 참조가 지워졌거나 비어 있을 때 쓰는 설명 */
export const FALLBACK = {
  COLLECT: "센서 수집",
  FEEDBACK: "체감 피드백",
  REDEEM: "쿠폰 교환",
  ADMIN: "운영자 지급",
} as const;

const GRANT_ID = /^[0-9]{1,18}$/;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** .in() 목록이 길면 URL이 너무 길어지므로 나눠서 묻는다 */
const CHUNK = 200;

/** keyCol 값 → valCol 값 맵. 맵의 키는 문자열로 맞추고, 값은 DB가 준 그대로 둔다(다음 조회의 .in()에 쓴다) */
async function lookup(
  supabase: SupabaseClient,
  table: string,
  keyCol: string,
  valCol: string,
  keys: readonly unknown[],
): Promise<Map<string, unknown>> {
  const map = new Map<string, unknown>();
  const unique = [...new Map(keys.map((k) => [String(k), k])).values()];
  for (let i = 0; i < unique.length; i += CHUNK) {
    const { data, error } = await supabase
      .from(table)
      .select(`${keyCol}, ${valCol}`)
      .in(keyCol, unique.slice(i, i + CHUNK));
    if (error) {
      console.error(`[point-history] ${table} 조회 실패`, error);
      throw new ApiError("INTERNAL");
    }
    for (const r of (data ?? []) as unknown as Record<string, unknown>[]) map.set(String(r[keyCol]), r[valCol]);
  }
  return map;
}

/** 참조 id → 다음 표의 id → 이름 (조회 2번, 참조가 없으면 0번) */
async function twoStep(
  supabase: SupabaseClient,
  refs: string[],
  first: { table: string; key: string; val: string },
  second: { table: string; key: string; val: string },
): Promise<Map<string, string>> {
  if (refs.length === 0) return new Map();
  const mid = await lookup(supabase, first.table, first.key, first.val, refs);
  if (mid.size === 0) return new Map();
  const names = await lookup(supabase, second.table, second.key, second.val, [...mid.values()]);
  const out = new Map<string, string>();
  for (const [ref, m] of mid) {
    const name = names.get(String(m));
    if (name !== undefined) out.set(ref, String(name));
  }
  return out;
}

/** 내역 행마다 설명을 붙여 같은 순서로 돌려준다 */
export async function describeLedger(supabase: SupabaseClient, rows: readonly LedgerRow[]): Promise<string[]> {
  // ref_id는 text 열이고 collections.id·coupons.id는 uuid다. uuid가 아닌 값을 .in()에 넣으면 DB 오류가 나므로 거른다
  const refsOf = (reason: LedgerRow["reason"]) =>
    rows.filter((r) => r.reason === reason && r.ref_id !== null && UUID.test(r.ref_id)).map((r) => r.ref_id!);

  // ADMIN의 ref_id는 admin_grants.id(숫자)다
  const grantRefs = rows.filter((r) => r.reason === "ADMIN" && r.ref_id !== null && GRANT_ID.test(r.ref_id)).map((r) => r.ref_id!);

  const [sensorByCollection, rewardByCoupon, noteByGrant] = await Promise.all([
    twoStep(supabase, refsOf("COLLECT"), { table: "collections", key: "id", val: "sensor_id" }, { table: "sensors", key: "id", val: "name" }),
    twoStep(supabase, refsOf("REDEEM"), { table: "coupons", key: "id", val: "reward_id" }, { table: "rewards", key: "id", val: "name" }),
    grantRefs.length === 0 ? Promise.resolve(new Map<string, unknown>()) : lookup(supabase, "admin_grants", "id", "note", grantRefs),
  ]);

  return rows.map((r) => {
    if (r.reason === "FEEDBACK") return FALLBACK.FEEDBACK;
    if (r.reason === "ADMIN") {
      const note = r.ref_id === null ? undefined : noteByGrant.get(r.ref_id);
      return note === undefined ? FALLBACK.ADMIN : `${FALLBACK.ADMIN} · ${String(note)}`;
    }
    const name = r.ref_id === null ? undefined : (r.reason === "COLLECT" ? sensorByCollection : rewardByCoupon).get(r.ref_id);
    if (r.reason === "COLLECT") return name === undefined ? FALLBACK.COLLECT : `${name} 센서 수집`;
    return name === undefined ? FALLBACK.REDEEM : `${name} 교환`;
  });
}

/** 원장 행 → openapi PointEntry (같은 순서). ref_id는 명세상 nullable이라 없으면 null로 내보낸다 */
export async function historyEntries(supabase: SupabaseClient, rows: readonly LedgerRow[]): Promise<PointEntry[]> {
  const descriptions = await describeLedger(supabase, rows);
  return rows.map((r, i) => ({
    // 숫자가 아닌 값(열 이름 오타·스키마 변경)은 null로 흘리지 않고 500으로 막는다
    id: num(r.id),
    amount: num(r.amount),
    reason: r.reason,
    description: descriptions[i]!,
    ref_id: r.ref_id,
    created_at: toIsoUtc(r.created_at),
  }));
}
