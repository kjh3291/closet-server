// B13 POST /v1/admin/users/{id}/coupons — 운영자 쿠폰 지급 {reward_id, note} (#47).
// 포인트는 차감하지 않고 품목 재고만 1 줄인다. 판매 중지 품목도 줄 수 있다(보상·사과용).
// 지급과 기록은 DB 함수 fn_admin_grant_coupon이 한 트랜잭션으로 한다. 돌려준 {status, body}를 그대로 응답한다
// (없는 사용자·품목 404 NOT_FOUND, 재고 없음 409 OUT_OF_STOCK 포함).

import { requireAdmin } from "@/lib/admin";
import { callFn } from "@/lib/db";
import { handle, json } from "@/lib/errors";
import { grantCouponBody, parse, parseBody, userIdPath } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const admin = await requireAdmin(req);
  const { id } = parse(userIdPath, await ctx.params);
  const { reward_id, note } = await parseBody(req, grantCouponBody);
  const r = await callFn("fn_admin_grant_coupon", { p_user_id: id, p_reward_id: reward_id, p_note: note, p_admin: admin.email });
  return json(r.status, r.body);
});
