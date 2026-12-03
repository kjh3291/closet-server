import { beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN_UNAUTHORIZED_MESSAGE, requireAdmin, supabaseVerifier, type AdminVerifier, type VerifiedClaims } from "@/lib/admin";
import { ApiError } from "@/lib/errors";

// 기본 확인기(supabaseVerifier)가 부르는 db().auth.getUser만 가짜로 바꾼다. 네트워크에 나가지 않는다
const getUser = vi.fn();
vi.mock("@/lib/db", () => ({ db: () => ({ auth: { getUser } }) }));

const req = (auth?: string) =>
  new Request("http://localhost/v1/admin/x", { headers: auth === undefined ? {} : { authorization: auth } });

/** 가짜 확인기: "good" 토큰이면 주어진 클레임, 아니면 null(서명 실패) */
const verifier = (claims: VerifiedClaims & Record<string, unknown>): AdminVerifier =>
  async (jwt) => (jwt === "good" ? claims : null);

async function statusOf(p: Promise<unknown>): Promise<number> {
  try {
    await p;
    return 200;
  } catch (e) {
    if (e instanceof ApiError) return e.status;
    throw e;
  }
}

describe("requireAdmin", () => {
  it("app_metadata.role=admin이면 이메일을 돌려준다", async () => {
    const v = verifier({ email: "admin@example.com", app_metadata: { role: "admin" } });
    await expect(requireAdmin(req("Bearer good"), v)).resolves.toEqual({ email: "admin@example.com" });
  });

  it("user_metadata.role=admin만 있으면 403 (사용자가 바꿀 수 있는 값)", async () => {
    const v = verifier({ email: "u@example.com", app_metadata: {}, user_metadata: { role: "admin" } });
    expect(await statusOf(requireAdmin(req("Bearer good"), v))).toBe(403);
  });

  it("역할이 없거나 다르면 403", async () => {
    expect(await statusOf(requireAdmin(req("Bearer good"), verifier({ email: "u@x", app_metadata: null })))).toBe(403);
    expect(
      await statusOf(requireAdmin(req("Bearer good"), verifier({ email: "u@x", app_metadata: { role: "Admin" } }))),
    ).toBe(403);
    expect(
      await statusOf(requireAdmin(req("Bearer good"), verifier({ email: "u@x", app_metadata: { roles: ["admin"] } }))),
    ).toBe(403);
  });

  it("관리자라도 이메일이 없으면 403", async () => {
    expect(await statusOf(requireAdmin(req("Bearer good"), verifier({ app_metadata: { role: "admin" } })))).toBe(403);
  });

  it("토큰이 없거나 확인에 실패하면 401", async () => {
    const v = verifier({ email: "admin@example.com", app_metadata: { role: "admin" } });
    expect(await statusOf(requireAdmin(req(), v))).toBe(401);
    expect(await statusOf(requireAdmin(req("Bearer forged"), v))).toBe(401);
  });

  it("401 문구는 관리자용(다시 로그인), 사용자 앱 문구가 아니다", async () => {
    const v = verifier({ email: "admin@example.com", app_metadata: { role: "admin" } });
    for (const r of [req(), req("Bearer forged")]) {
      const e = await requireAdmin(r, v).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(ApiError);
      expect((e as ApiError).message).toBe(ADMIN_UNAUTHORIZED_MESSAGE);
    }
    expect(ADMIN_UNAUTHORIZED_MESSAGE).toBe("다시 로그인해 주세요");
  });
});

describe("supabaseVerifier (auth.getUser)", () => {
  beforeEach(() => getUser.mockReset());

  const ok = (user: Record<string, unknown>) => getUser.mockResolvedValue({ data: { user }, error: null });

  it("Auth 서버가 돌려준 user.app_metadata.role=admin이면 통과하고 user.email을 쓴다", async () => {
    ok({ id: "u1", email: "admin@example.com", app_metadata: { role: "admin" }, user_metadata: {} });
    await expect(requireAdmin(req("Bearer jwt-1"))).resolves.toEqual({ email: "admin@example.com" });
    expect(getUser).toHaveBeenCalledWith("jwt-1");
  });

  it("user_metadata.role=admin만 있으면 403", async () => {
    ok({ id: "u1", email: "u@example.com", app_metadata: {}, user_metadata: { role: "admin" } });
    expect(await statusOf(requireAdmin(req("Bearer jwt-1")))).toBe(403);
  });

  it("역할을 뺀 뒤에는 같은 토큰이라도 바로 403 (토큰 클레임이 아니라 현재 사용자 정보를 본다)", async () => {
    ok({ id: "u1", email: "admin@example.com", app_metadata: { role: "admin" } });
    expect(await statusOf(requireAdmin(req("Bearer jwt-1")))).toBe(200);
    ok({ id: "u1", email: "admin@example.com", app_metadata: {} });
    expect(await statusOf(requireAdmin(req("Bearer jwt-1")))).toBe(403);
  });

  it("Auth 서버가 4xx(만료·로그아웃·지워진 사용자)면 401", async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: { status: 403, message: "session_not_found" } });
    expect(await statusOf(requireAdmin(req("Bearer jwt-1")))).toBe(401);
    getUser.mockResolvedValue({ data: { user: null }, error: { status: 401, message: "bad_jwt" } });
    expect(await statusOf(requireAdmin(req("Bearer jwt-1")))).toBe(401);
  });

  it("Auth 서버 장애·통신 오류는 401이 아니라 500", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    getUser.mockResolvedValue({ data: { user: null }, error: { status: 0, message: "fetch failed" } });
    expect(await statusOf(supabaseVerifier("jwt-1"))).toBe(500);
    getUser.mockResolvedValue({ data: { user: null }, error: { status: 503, message: "unavailable" } });
    expect(await statusOf(supabaseVerifier("jwt-1"))).toBe(500);
    spy.mockRestore();
  });
});
