// A10 GET /v1/points?limit — 잔액과 최신순 내역. 잔액은 point_ledger.amount 합계다(따로 저장하지 않는다).

import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { handle, json } from "@/lib/errors";
import { describeEntries, type LedgerRow } from "@/lib/user2/points";
import { must, num } from "@/lib/user2/query";
import { pointSumsOf } from "@/lib/points";
import { toIsoUtc } from "@/lib/time";
import { parseQuery, pointsQuery } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

  const [sums, descriptions] = await Promise.all([pointSumsOf(supabase, user.id), describeEntries(supabase, rows)]);

  return json(200, {
    balance: sums.balance,
    history: rows.map((r, i) => ({
      id: num(r.id),
      amount: num(r.amount),
      reason: r.reason,
      description: descriptions[i],
      created_at: toIsoUtc(r.created_at),
    })),
  });
});
