// A7 POST /v1/feedback — 체감 피드백. 하루 1회·보정값 갱신·적립은 DB 함수 fn_feedback이 한 번에 처리한다.

import { requireUser } from "@/lib/auth";
import { callFn } from "@/lib/db";
import { handle, json } from "@/lib/errors";
import { feedbackBody, parseBody } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handle(async (req: Request) => {
  const user = await requireUser(req);
  // band·feel_temp_c가 null(추천 NONE)이면 여기서 400 INVALID_FIELD
  const body = await parseBody(req, feedbackBody);
  const r = await callFn("fn_feedback", {
    p_user_id: user.id,
    p_feel: body.feel,
    p_band: body.band,
    p_feel_temp_c: body.feel_temp_c,
  });
  return json(r.status, r.body);
});
