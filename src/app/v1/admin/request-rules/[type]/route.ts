// B9 PATCH /v1/admin/request-rules/{type} — 판단 기준 수정. 보낸 항목만 바꾸고 수정자·시각을 남긴다 (FR-20)

import { requireAdmin } from "@/lib/admin";
import { db } from "@/lib/db";
import { ApiError, handle, json } from "@/lib/errors";
import { parseBody, requestRulePatchBody, requestTypePath } from "@/lib/validate";
import { checkError } from "@/lib/admin2/query";
import { RULE_COLUMNS, toRequestRule, type RuleRow } from "@/lib/admin2/request-rules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const PATCH = handle(async (req: Request, ctx: { params: Promise<{ type: string }> }) => {
  const admin = await requireAdmin(req);
  // 없는 요청 종류는 "그런 기준이 없다"로 보고 404 (형식 오류 400이 아니라)
  const typeResult = requestTypePath.safeParse(await ctx.params);
  if (!typeResult.success) throw new ApiError("NOT_FOUND", "없는 요청 종류입니다");
  const { type } = typeResult.data;
  const body = await parseBody(req, requestRulePatchBody);

  const patch = {
    ...Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)),
    updated_by: admin.email,
    updated_at: new Date().toISOString(),
  };
  const res = await db().from("request_rules").update(patch).eq("request_type", type).select(RULE_COLUMNS).maybeSingle();
  checkError(res, "B9 request_rules update");
  if (res.data === null) throw new ApiError("NOT_FOUND", "없는 요청 종류입니다");
  return json(200, toRequestRule(res.data as RuleRow));
});
