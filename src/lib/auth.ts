// 앱 사용자 인증: 익명 토큰(ck_…). 원문은 앱에만 두고 서버는 SHA-256 해시만 저장한다.

import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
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

// ───────── 학번 로그인 PIN (A16·A17) ─────────
// 숫자 4자리라 경우의 수가 1만 개뿐이다. 해시는 DB 유출 대비이고, 실제 방어는 10분에 5번 시도 예약(fn_pin_login_attempt)이다.
// PIN 원문과 해시는 로그에 남기지 않는다.

const PIN_KEYLEN = 32;
const PIN_SALT_BYTES = 16;

function scryptAsync(pin: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(pin, salt, PIN_KEYLEN, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

/** PIN → "scrypt$<salt b64url>$<hash b64url>" (salt는 16바이트 난수라 같은 PIN도 매번 다르다) */
export async function hashPin(pin: string): Promise<string> {
  const salt = randomBytes(PIN_SALT_BYTES);
  const key = await scryptAsync(pin, salt);
  return ["scrypt", salt.toString("base64url"), key.toString("base64url")].join("$");
}

/** 저장된 해시와 PIN 비교(timingSafeEqual). 형식이 이상한 해시는 false (예외를 던지지 않는다) */
export async function verifyPin(pin: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const salt = Buffer.from(parts[1]!, "base64url");
  const expected = Buffer.from(parts[2]!, "base64url");
  if (salt.length !== PIN_SALT_BYTES || expected.length !== PIN_KEYLEN) return false;
  const actual = await scryptAsync(pin, salt);
  return timingSafeEqual(actual, expected);
}

/** 없는 학번에도 scrypt를 한 번 돌려 응답 시간을 맞추는 데 쓰는 가짜 해시 */
export const DUMMY_PIN_HASH = ["scrypt", Buffer.alloc(PIN_SALT_BYTES, 7).toString("base64url"), Buffer.alloc(PIN_KEYLEN).toString("base64url")].join("$");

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
