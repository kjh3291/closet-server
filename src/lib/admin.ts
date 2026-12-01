// 관리자 인증: Supabase Auth 로그인 JWT → 서명 확인 → app_metadata.role === "admin".
// user_metadata는 사용자가 스스로 바꿀 수 있으므로 절대 보지 않는다.

import { bearerToken } from "./auth";
import { db } from "./db";
import { ApiError } from "./errors";

/** 확인된 JWT에서 필요한 부분만 */
export type VerifiedClaims = {
  email?: string | null;
  app_metadata?: Record<string, unknown> | null;
};

/** JWT를 확인해 클레임을 돌려준다. 잘못된·만료된 토큰이면 null. 테스트에서는 가짜로 바꿔 넣는다 */
export type AdminVerifier = (jwt: string) => Promise<VerifiedClaims | null>;

/**
 * 기본 확인기: supabase-js auth.getClaims(jwt).
 * 비대칭 서명 키면 JWKS로 서버 안에서 확인하고, 대칭 키 프로젝트면 Auth 서버에 물어본다.
 * 주의: 클레임은 토큰 발급 시점의 app_metadata다. 관리자 권한을 빼도 토큰 만료(기본 1시간)까지는 남는다.
 */
export const supabaseVerifier: AdminVerifier = async (jwt) => {
  const { data, error } = await db().auth.getClaims(jwt);
  if (error || !data) return null;
  const claims = data.claims;
  return {
    email: typeof claims.email === "string" ? claims.email : null,
    app_metadata: (claims.app_metadata as Record<string, unknown> | undefined) ?? null,
  };
};

export type Admin = { email: string };

/** 관리자만 통과. 토큰 없음·잘못됨 401 UNAUTHORIZED, 관리자 역할 없음 403 FORBIDDEN. reviewed_by·updated_by에 쓸 이메일을 돌려준다 */
export async function requireAdmin(req: Request, verify: AdminVerifier = supabaseVerifier): Promise<Admin> {
  const jwt = bearerToken(req);
  if (jwt === null) throw new ApiError("UNAUTHORIZED");

  const claims = await verify(jwt);
  if (claims === null) throw new ApiError("UNAUTHORIZED");

  if (claims.app_metadata?.role !== "admin") throw new ApiError("FORBIDDEN");
  // 관리자 계정은 이메일 로그인 계정이다. 이메일이 없으면 기록할 이름이 없으므로 거절한다
  if (typeof claims.email !== "string" || claims.email === "") throw new ApiError("FORBIDDEN");

  return { email: claims.email };
}
