// 정기 작업(/internal/jobs/*) 인증: "Authorization: Bearer {JOB_SECRET}".
// Supabase Cron(pg_cron + Vault)이 호출한다.

import { createHash, timingSafeEqual } from "node:crypto";
import { bearerToken } from "./auth";
import { env } from "./env";
import { ApiError } from "./errors";

/**
 * 두 문자열이 같은지 걸리는 시간이 일정하게 비교한다.
 * timingSafeEqual은 길이가 다르면 예외를 던지고 길이 차이도 새므로, 양쪽을 SHA-256으로 같은 길이로 만든 뒤 비교한다.
 */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a, "utf8").digest();
  const hb = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(ha, hb);
}

/** JOB_SECRET이 맞지 않으면 401 UNAUTHORIZED */
export function requireJob(req: Request, secret: string = env().JOB_SECRET): void {
  const token = bearerToken(req);
  if (token === null || !safeEqual(token, secret)) throw new ApiError("UNAUTHORIZED");
}
