// A1 POST /v1/users — 익명 사용자 생성, 토큰 발급, 기본 의복 지급 (openapi createUser)
// 토큰 원문은 이 응답에만 싣고, DB에는 해시만 넘긴다.

import { hashToken, issueToken } from "@/lib/auth";
import { callFn } from "@/lib/db";
import { ApiError, handle, json } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handle(async () => {
  const token = issueToken();
  const { status, body } = await callFn("fn_create_user", { p_token_hash: hashToken(token) });
  if (status !== 201) return json(status, body);

  const b = body as { user_id?: unknown; default_items?: unknown };
  if (typeof b.user_id !== "string" || !Array.isArray(b.default_items)) {
    console.error("[A1] fn_create_user 응답 모양이 다름");
    throw new ApiError("INTERNAL");
  }
  // 필드 순서: openapi 예시와 같게
  return json(201, { user_id: b.user_id, token, default_items: b.default_items });
});
