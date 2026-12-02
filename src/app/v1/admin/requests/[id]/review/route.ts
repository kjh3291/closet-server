// B11 POST /v1/admin/requests/{id}/review — 검토 대기 요청 승인·반려 (FR-20)
// 판단과 반영은 DB 함수 fn_review_request가 한 트랜잭션으로 한다. 돌려준 {status, body}를 그대로 응답한다
// (없는 요청 404 NOT_FOUND, 이미 처리됨 409 REQUEST_ALREADY_REVIEWED 포함).

import { requireAdmin } from "@/lib/admin";
import { callFn } from "@/lib/db";
import { handle, json } from "@/lib/errors";
import { parse, parseBody, requestIdPath, reviewBody } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const admin = await requireAdmin(req);
  const { id } = parse(requestIdPath, await ctx.params);
  const { decision } = await parseBody(req, reviewBody);
  const r = await callFn("fn_review_request", { p_id: id, p_decision: decision, p_admin: admin.email });
  return json(r.status, r.body);
});
