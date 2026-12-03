// 관리자 인증: Supabase Auth 로그인 JWT → Auth 서버에 사용자 조회(getUser) → app_metadata.role === "admin".
// user_metadata는 사용자가 스스로 바꿀 수 있으므로 절대 보지 않는다.

import { bearerToken } from "./auth";
import { db } from "./db";
import { ApiError } from "./errors";

/** Auth 서버가 확인해 준 사용자 정보에서 필요한 부분만 */
export type VerifiedClaims = {
  email?: string | null;
  app_metadata?: Record<string, unknown> | null;
};

/** JWT로 사용자를 확인해 돌려준다. 잘못된·만료된 토큰이면 null, 확인 자체가 안 되면 ApiError INTERNAL. 테스트에서는 가짜로 바꿔 넣는다 */
export type AdminVerifier = (jwt: string) => Promise<VerifiedClaims | null>;

/**
 * 기본 확인기: supabase-js auth.getUser(jwt).
 * 토큰 안의 클레임을 믿지 않고 매번 Auth 서버에 현재 사용자 정보를 묻는다.
 * 그래서 관리자 역할을 빼거나 로그아웃시키면 토큰 만료(기본 1시간)를 기다리지 않고 바로 막힌다.
 * 대가: 관리자 요청마다 Auth 서버 왕복이 한 번 더 생긴다(관리자 화면만 쓰므로 감수한다).
 * 역할은 user.app_metadata.role, 이메일은 user.email만 본다. user_metadata는 보지 않는다.
 */
export const supabaseVerifier: AdminVerifier = async (jwt) => {
  const { data, error } = await db().auth.getUser(jwt);
  if (error) {
    // 4xx(잘못된·만료된 토큰, 지워진 사용자, 끝난 세션)만 401로 본다.
    // Auth 서버 장애·통신 오류까지 401로 바꾸면 관리자 화면이 로그인 화면으로 튕기므로 500으로 돌려준다
    const status = (error as { status?: unknown }).status;
    if (typeof status === "number" && status >= 400 && status < 500) return null;
    console.error("[requireAdmin] Auth 서버 확인 실패", error);
    throw new ApiError("INTERNAL");
  }
  if (!data.user) return null;
  const user = data.user;
  return {
    email: typeof user.email === "string" ? user.email : null,
    app_metadata: (user.app_metadata as Record<string, unknown> | undefined) ?? null,
  };
};

export type Admin = { email: string };

/** 관리자 화면용 401 문구. 사용자 앱 문구("다시 시작해 주세요")와 달리 로그인 화면으로 보낸다 */
export const ADMIN_UNAUTHORIZED_MESSAGE = "다시 로그인해 주세요";

/** 관리자만 통과. 토큰 없음·잘못됨 401 UNAUTHORIZED, 관리자 역할 없음 403 FORBIDDEN. reviewed_by·updated_by에 쓸 이메일을 돌려준다 */
export async function requireAdmin(req: Request, verify: AdminVerifier = supabaseVerifier): Promise<Admin> {
  const jwt = bearerToken(req);
  if (jwt === null) throw new ApiError("UNAUTHORIZED", ADMIN_UNAUTHORIZED_MESSAGE);

  const claims = await verify(jwt);
  if (claims === null) throw new ApiError("UNAUTHORIZED", ADMIN_UNAUTHORIZED_MESSAGE);

  if (claims.app_metadata?.role !== "admin") throw new ApiError("FORBIDDEN");
  // 관리자 계정은 이메일 로그인 계정이다. 이메일이 없으면 기록할 이름이 없으므로 거절한다
  if (typeof claims.email !== "string" || claims.email === "") throw new ApiError("FORBIDDEN");

  return { email: claims.email };
}
