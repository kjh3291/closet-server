// A12 POST /v1/redemptions — 쿠폰 교환. 수량·잔액 확인과 발급·차감은 DB 함수 fn_redeem이 한 번에 처리한다.

import { requireUser } from "@/lib/auth";
import { callFn } from "@/lib/db";
import { handle, json } from "@/lib/errors";
import { parseBody, redemptionBody } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handle(async (req: Request) => {
  const user = await requireUser(req);
  const body = await parseBody(req, redemptionBody);
  const r = await callFn("fn_redeem", {
    p_user_id: user.id,
    p_request_id: body.request_id,
    p_reward_id: body.reward_id,
  });
  return json(r.status, r.body);
});
