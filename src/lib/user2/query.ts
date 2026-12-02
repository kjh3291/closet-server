// 사용자 API(A7~A15) 공용 도우미. src/lib 공용 파일은 고치지 않고 여기에 둔다.

import type { SupabaseClient } from "@supabase/supabase-js";
import { ApiError } from "@/lib/errors";

/** supabase-js 조회 결과 모양 중 여기서 쓰는 부분 */
type QueryResult<T> = { data: T | null; error: unknown; count?: number | null };

/**
 * 조회 결과에서 data를 꺼낸다. DB 오류는 로그에만 남기고 500 INTERNAL로 바꾼다.
 * data가 null이면(행 없음 등) fallback을 돌려준다.
 */
export function must<T>(res: QueryResult<T>, label: string, fallback: T): T {
  if (res.error) {
    console.error(`[${label}] DB 조회 실패`, res.error);
    throw new ApiError("INTERNAL");
  }
  return res.data ?? fallback;
}

/** numeric·bigint 열은 문자열로 올 수 있어 숫자로 맞춘다 */
export function num(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) throw new RangeError(`숫자가 아닙니다: ${String(v)}`);
  return n;
}

/** 중복을 뺀 배열 (in() 조회용) */
export function uniq<T>(xs: Iterable<T>): T[] {
  return [...new Set(xs)];
}

export const SLOTS = ["OUTER", "TOP", "BOTTOM", "ACC"] as const;
export type SlotName = (typeof SLOTS)[number];
export type WearingMap = Record<SlotName, string | null>;

/** wearing 행들 → {OUTER, TOP, BOTTOM, ACC} (빈 칸은 null) */
export function toWearing(rows: { slot: string; item_id: string }[]): WearingMap {
  const out: WearingMap = { OUTER: null, TOP: null, BOTTOM: null, ACC: null };
  for (const r of rows) {
    if ((SLOTS as readonly string[]).includes(r.slot)) out[r.slot as SlotName] = r.item_id;
  }
  return out;
}

/** PostgREST가 한 번에 돌려주는 최대 행 수(기본 max-rows 1000)보다 작게 잡은 쪽 크기 */
export const PAGE_SIZE = 1000;

/** 사용자의 현재 착용 상태 (A8·A9) */
export async function readWearing(supabase: SupabaseClient, userId: string): Promise<WearingMap> {
  const rows = must(
    await supabase.from("wearing").select("slot, item_id").eq("user_id", userId),
    "wearing",
    [] as { slot: string; item_id: string }[],
  );
  return toWearing(rows);
}
