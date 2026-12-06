// 앱 사용자 인증: 익명 토큰(ck_…). 원문은 앱에만 두고 서버는 SHA-256 해시만 저장한다.

import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { db } from "./db";
import { ApiError } from "./errors";

/** 새 토큰: "ck_" + 32바이트 난수(base64url, 43자) */
export function issueToken(): string {
  return "ck_" + randomBytes(32).toString("base64url");
}

/** 토큰 → users.token_hash 에 저장하는 값 (sha256 hex 64자) */
export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** "Authorization: Bearer <값>" 에서 값만 꺼낸다. 없거나 형식이 다르면 null */
export function bearerToken(req: Request): string | null {
  const header = req.headers.get("authorization");
  if (header === null) return null;
  const m = /^Bearer[ \t]+(\S+)[ \t]*$/i.exec(header);
  return m?.[1] ?? null;
}

export type UserRow = {
  id: string;
  bmi_band: "THIN" | "NORMAL" | "HEAVY" | null;
  styles: string[];
  feedback_offset_c: number;
  request_offset_c: number;
  is_test: boolean;
  student_id: string | null;
  created_at: string;
};

const USER_COLUMNS = "id, bmi_band, styles, feedback_offset_c, request_offset_c, is_test, student_id, created_at";

/** 토큰으로 사용자를 찾는다. 토큰이 없거나 맞는 사용자가 없으면 401 UNAUTHORIZED */
export async function requireUser(req: Request, supabase: SupabaseClient = db()): Promise<UserRow> {
  const token = bearerToken(req);
  if (token === null) throw new ApiError("UNAUTHORIZED");

  const { data, error } = await supabase
    .from("users")
    .select(USER_COLUMNS)
    .eq("token_hash", hashToken(token))
    .maybeSingle<UserRow>();
  if (error) {
    console.error("[requireUser] 사용자 조회 실패", error);
    throw new ApiError("INTERNAL");
  }
  if (data === null) throw new ApiError("UNAUTHORIZED");
  // numeric 열은 문자열로 올 수도 있어 숫자로 맞춘다
  return {
    ...data,
    feedback_offset_c: Number(data.feedback_offset_c),
    request_offset_c: Number(data.request_offset_c),
  };
}
