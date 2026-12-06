// B3 GET /v1/admin/users/{id}/points — 한 사용자의 포인트 잔액과 전체 내역(최신순) (FR-16)
// B12 POST /v1/admin/users/{id}/points — 운영자 포인트 지급 {amount, note} (#47).
//   지급과 기록은 DB 함수 fn_admin_grant_points가 한 트랜잭션으로 한다. 돌려준 {status, body}를 그대로 응답한다.

import { requireAdmin } from "@/lib/admin";
import { callFn, db } from "@/lib/db";
import { ApiError, handle, json } from "@/lib/errors";
import { grantPointsBody, parse, parseBody, userIdPath } from "@/lib/validate";
import { checkError, fetchAll } from "@/lib/admin2/query";
import { historyEntries, type LedgerRow } from "@/lib/point-history";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  await requireAdmin(req);
  const { id } = parse(userIdPath, await ctx.params);
  const supabase = db();

  const userRes = await supabase.from("users").select("id, student_id").eq("id", id).maybeSingle<{ id: string; student_id: string | null }>();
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
    student_id: userRes.data.student_id,
    balance: history.reduce((sum, h) => sum + h.amount, 0),
    history,
  });
});

export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const admin = await requireAdmin(req);
  const { id } = parse(userIdPath, await ctx.params);
  const { amount, note } = await parseBody(req, grantPointsBody);
  const r = await callFn("fn_admin_grant_points", { p_user_id: id, p_amount: amount, p_note: note, p_admin: admin.email });
  return json(r.status, r.body);
});
