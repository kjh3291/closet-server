import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { bearerToken, hashToken, issueToken } from "@/lib/auth";
import { requireJob, safeEqual } from "@/lib/job";
import { ApiError } from "@/lib/errors";

const req = (auth?: string) =>
  new Request("http://localhost/x", { headers: auth === undefined ? {} : { authorization: auth } });

describe("토큰", () => {
  it("ck_ + base64url 32바이트(43자)", () => {
    const t = issueToken();
    expect(t).toMatch(/^ck_[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(t.slice(3), "base64url")).toHaveLength(32);
  });

  it("매번 다르다", () => {
    const set = new Set(Array.from({ length: 100 }, issueToken));
    expect(set.size).toBe(100);
  });

  it("해시는 sha256 hex 64자이고 같은 입력이면 같다", () => {
    expect(hashToken("ck_abc")).toBe(createHash("sha256").update("ck_abc").digest("hex"));
    expect(hashToken("ck_abc")).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken("ck_abc")).not.toBe(hashToken("ck_abd"));
  });

  it("Bearer 헤더 파싱", () => {
    expect(bearerToken(req("Bearer ck_x"))).toBe("ck_x");
    expect(bearerToken(req("bearer ck_x"))).toBe("ck_x");
    expect(bearerToken(req())).toBeNull();
    expect(bearerToken(req("Basic abc"))).toBeNull();
    expect(bearerToken(req("Bearer "))).toBeNull();
    expect(bearerToken(req("Bearer a b"))).toBeNull();
  });
});

describe("정기 작업 비밀값", () => {
  it("safeEqual: 같으면 true, 다르거나 길이가 달라도 예외 없이 false", () => {
    expect(safeEqual("secret", "secret")).toBe(true);
    expect(safeEqual("secret", "secreT")).toBe(false);
    expect(safeEqual("secret", "secret-longer")).toBe(false);
    expect(safeEqual("", "secret")).toBe(false);
  });

  it("requireJob: 맞으면 통과, 틀리거나 없으면 401", () => {
    expect(() => requireJob(req("Bearer s3cret"), "s3cret")).not.toThrow();
    for (const h of [undefined, "Bearer wrong", "s3cret", "Bearer s3cret-x"]) {
      try {
        requireJob(req(h), "s3cret");
        expect.unreachable();
      } catch (e) {
        expect(e).toBeInstanceOf(ApiError);
        expect((e as ApiError).status).toBe(401);
      }
    }
  });
});
