import { describe, expect, it } from "vitest";
import { requireAdmin, type AdminVerifier, type VerifiedClaims } from "@/lib/admin";
import { ApiError } from "@/lib/errors";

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
});
