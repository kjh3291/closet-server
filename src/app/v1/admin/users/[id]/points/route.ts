// B3 GET /v1/admin/users/{id}/points — 한 사용자의 포인트 잔액과 전체 내역(최신순) (FR-16)

import { requireAdmin } from "@/lib/admin";
import { db } from "@/lib/db";
import { ApiError, handle, json } from "@/lib/errors";
import { parse, userIdPath } from "@/lib/validate";
import { checkError, fetchAll } from "@/lib/admin2/query";
import { historyEntries, type LedgerRow } from "@/lib/point-history";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  await requireAdmin(req);
  const { id } = parse(userIdPath, await ctx.params);
  const supabase = db();

  const userRes = await supabase.from("users").select("id").eq("id", id).maybeSingle();
  checkError(userRes, "B3 users");
  if (userRes.data === null) throw new ApiError("NOT_FOUND", "없는 사용자입니다");

  const raw = await fetchAll<LedgerRow>(
    (from, to) =>
      supabase
        .from("point_ledger")
        .select("id, amount, reason, ref_id, created_at")
        .eq("user_id", id)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to),
    "B3 point_ledger",
  );
  const history = await historyEntries(supabase, raw);

  return json(200, {
    user_id: id,
    balance: history.reduce((sum, h) => sum + h.amount, 0),
    history,
  });
});
