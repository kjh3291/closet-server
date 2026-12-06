// Supabase 서버 클라이언트 (서버 전용 키). 브라우저 코드에서 불러오지 않는다.
// DB 함수는 모두 jsonb {"status", "body"}를 돌려주므로 callFn()으로 부르고 그대로 응답한다.

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env } from "./env";
import { ApiError } from "./errors";

let client: SupabaseClient | null = null;

/** 프로세스당 하나만 만든다. 서버라 세션을 저장·갱신하지 않는다 */
export function db(): SupabaseClient {
  if (client === null) {
    const { SUPABASE_URL, SUPABASE_SECRET_KEY } = env();
    client = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
  }
  return client;
}

/** DB 함수: 20261202000000_functions.sql 6개 + 20261206000000_admin_grants.sql 2개 */
export type FnName =
  | "fn_create_user"
  | "fn_save_collection"
  | "fn_feedback"
  | "fn_redeem"
  | "fn_request"
  | "fn_review_request"
  | "fn_admin_grant_points"
  | "fn_admin_grant_coupon";

export type FnResult = { status: number; body: unknown };

/**
 * DB 함수 호출. 인자 이름은 SQL과 같이 p_ 접두사를 붙인다 (예: { p_user_id, p_request_id }).
 * DB·통신 오류나 예상과 다른 반환 모양은 ApiError INTERNAL(500)로 바꾼다. 원인은 로그에만 남긴다.
 */
export async function callFn(
  name: FnName,
  args: Record<string, unknown>,
  supabase: SupabaseClient = db(),
): Promise<FnResult> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) {
    console.error(`[callFn] ${name} 실패`, error);
    throw new ApiError("INTERNAL");
  }
  if (!isFnResult(data)) {
    console.error(`[callFn] ${name} 반환 모양이 {status, body}가 아님`);
    throw new ApiError("INTERNAL");
  }
  return { status: data.status, body: data.body };
}

function isFnResult(v: unknown): v is FnResult {
  return (
    typeof v === "object" &&
    v !== null &&
    "status" in v &&
    "body" in v &&
    typeof v.status === "number" &&
    Number.isInteger(v.status)
  );
}
