// B3 GET /v1/admin/users/{id}/points — 한 사용자의 포인트 잔액과 전체 내역(최신순) (FR-16)

import { requireAdmin } from "@/lib/admin";
import { db } from "@/lib/db";
import { ApiError, handle, json } from "@/lib/errors";
import { toIsoUtc } from "@/lib/time";
import { parse, userIdPath } from "@/lib/validate";
import { checkError, fetchAll, num } from "@/lib/admin2/query";
import { describeLedger, type LedgerRow } from "@/lib/admin2/point-description";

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
  const rows = raw.map((r) => ({ ...r, id: num(r.id), amount: num(r.amount) }));
  const descriptions = await describeLedger(supabase, rows);

  return json(200, {
    user_id: id,
    balance: rows.reduce((s, r) => s + r.amount, 0),
    // ref_id는 명세상 선택 필드라 넣지 않는다(관리자 화면은 설명만 쓴다)
    history: rows.map((r, i) => ({
      id: r.id,
      amount: r.amount,
      reason: r.reason,
      description: descriptions[i]!,
      created_at: toIsoUtc(r.created_at),
    })),
  });
});
