// A10 GET /v1/points?limit — 잔액과 최신순 내역. 잔액은 point_ledger.amount 합계다(따로 저장하지 않는다).
// 내역을 전부 받았으면(받은 행 수 = 전체 행 수) 잔액 = 내역 합(같은 읽기라 항상 일치), 잘렸으면 fn_point_balances.

import { num } from "@/lib/admin2/query";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { handle, json } from "@/lib/errors";
import { historyEntries, type LedgerRow } from "@/lib/point-history";
import { must } from "@/lib/user2/query";
import { pointSumsOf } from "@/lib/points";
import { parseQuery, pointsQuery } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async (req: Request) => {
  const user = await requireUser(req);
  const { limit } = parseQuery(req, pointsQuery);
  const supabase = db();

  // count: "exact" → 같은 요청에서 이 사용자의 전체 행 수도 받는다
  const res = await supabase
    .from("point_ledger")
    .select("id, amount, reason, ref_id, created_at", { count: "exact" })
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit);
  const rows = must(res, "A10 history", [] as LedgerRow[]);

  // 받은 행 수가 전체 행 수와 같으면 원장 전체를 한 번에 읽은 것이다 → 잔액을 그 합으로 계산해 내역과 항상 맞춘다
  // (따로 읽으면 그 사이에 들어온 적립·교환이 한쪽에만 보일 수 있다). 내역이 잘렸을 때만 DB 함수로 전체 합계를 구한다.
  // "limit보다 적게 왔으면 끝"으로 보지 않는다: PostgREST max_rows가 limit보다 작으면 잘렸는데도 적게 올 수 있다
  const complete = res.count !== null && rows.length === res.count;
  const [balance, history] = await Promise.all([
    complete
      ? Promise.resolve(rows.reduce((sum, r) => sum + num(r.amount), 0))
      : pointSumsOf(supabase, user.id).then((s) => s.balance),
    historyEntries(supabase, rows),
  ]);

  return json(200, { balance, history });
});
