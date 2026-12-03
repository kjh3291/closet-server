// 포인트 잔액: DB 함수 fn_point_balances(20261203000100_point_balances.sql)가 사용자별로 합쳐서 돌려준다.
// A3(잔액·오늘 수집 적립), A10(잔액), B2(사용자 전체 잔액)가 함께 쓴다. 원장을 직접 읽어 더하지 않는다.

import type { SupabaseClient } from "@supabase/supabase-js";
import { num } from "@/lib/admin2/query";
import { ApiError } from "@/lib/errors";

export type PointSums = { balance: number; todayCollect: number };

const ZERO: PointSums = { balance: 0, todayCollect: 0 };

/**
 * 함수 결과도 PostgREST 행 수 제한(max_rows, 기본 1000)을 받으므로 사용자 전체를 물을 때는 나눠 읽는다.
 * 프로젝트의 max_rows가 이보다 작을 수 있어 "짧은 페이지 = 끝"으로 보지 않고, 빈 페이지가 올 때까지 읽는다.
 */
const PAGE = 1000;

type Row = { user_id: string; balance: number | string; today_collect: number | string };

/**
 * 사용자별 잔액. userIds가 null이면 원장이 있는 모든 사용자.
 * kstDay(YYYY-MM-DD)를 주면 그날 수집 적립 합도 함께 준다. 원장이 없는 사용자는 맵에 없다(sumsOf가 0으로 본다).
 */
export async function pointBalances(
  supabase: SupabaseClient,
  userIds: readonly string[] | null,
  kstDay: string | null = null,
): Promise<Map<string, PointSums>> {
  const out = new Map<string, PointSums>();
  if (userIds !== null && userIds.length === 0) return out;
  const args = { p_user_ids: userIds === null ? null : [...userIds], p_kst_day: kstDay };
  let from = 0;
  for (;;) {
    const { data, error } = await supabase
      .rpc("fn_point_balances", args)
      .order("user_id")
      .range(from, from + PAGE - 1);
    if (error) {
      console.error("[points] fn_point_balances 실패", error);
      throw new ApiError("INTERNAL");
    }
    const rows = (data ?? []) as Row[];
    if (rows.length === 0) return out;
    for (const r of rows) out.set(r.user_id, { balance: num(r.balance), todayCollect: num(r.today_collect) });
    // 실제로 받은 행 수만큼 다음 위치로 간다(max_rows가 PAGE보다 작아도 빠지는 행이 없다)
    from += rows.length;
    // 사용자를 지정했으면 결과는 최대 그 수만큼이다 → 다 받았으면 빈 페이지를 확인하러 한 번 더 묻지 않는다(A3·A10은 1번 호출)
    if (userIds !== null && from >= userIds.length) return out;
  }
}

/** 한 사용자의 잔액(원장이 없으면 0) */
export async function pointSumsOf(supabase: SupabaseClient, userId: string, kstDay: string | null = null): Promise<PointSums> {
  return (await pointBalances(supabase, [userId], kstDay)).get(userId) ?? ZERO;
}
