// A10 GET /v1/points?limit — 잔액과 최신순 내역. 잔액은 point_ledger.amount 합계다(따로 저장하지 않는다).

import type { SupabaseClient } from "@supabase/supabase-js";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { handle, json } from "@/lib/errors";
import { describeEntries, type LedgerRow } from "@/lib/user2/points";
import { must, num, PAGE_SIZE } from "@/lib/user2/query";
import { toIsoUtc } from "@/lib/time";
import { parseQuery, pointsQuery } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 잔액: 한 번에 최대 PAGE_SIZE행씩 끝까지 읽어 더한다 (PostgREST 행 수 제한 때문에 한 번으로는 모자랄 수 있다) */
async function balanceOf(supabase: SupabaseClient, userId: string): Promise<number> {
  let sum = 0;
  for (let from = 0; ; from += PAGE_SIZE) {
    const rows = must(
      await supabase
        .from("point_ledger")
        .select("amount")
        .eq("user_id", userId)
        .order("id", { ascending: true })
        .range(from, from + PAGE_SIZE - 1),
      "A10 balance",
      [] as { amount: number | string }[],
    );
    for (const r of rows) sum += num(r.amount);
    if (rows.length < PAGE_SIZE) return sum;
  }
}

export const GET = handle(async (req: Request) => {
  const user = await requireUser(req);
  const { limit } = parseQuery(req, pointsQuery);
  const supabase = db();

  const rows = must(
    await supabase
      .from("point_ledger")
      .select("id, amount, reason, ref_id, created_at")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(limit),
    "A10 history",
    [] as LedgerRow[],
  );

  const [balance, descriptions] = await Promise.all([balanceOf(supabase, user.id), describeEntries(supabase, rows)]);

  return json(200, {
    balance,
    history: rows.map((r, i) => ({
      id: num(r.id),
      amount: num(r.amount),
      reason: r.reason,
      description: descriptions[i],
      created_at: toIsoUtc(r.created_at),
    })),
  });
});
