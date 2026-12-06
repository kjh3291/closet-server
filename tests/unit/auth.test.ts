import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DUMMY_PIN_HASH, bearerToken, hashPin, hashToken, issueToken, verifyPin } from "@/lib/auth";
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

describe("학번 로그인 PIN 해시", () => {
  it("scrypt$<salt 16바이트>$<hash 32바이트> 형식, 같은 PIN도 매번 다르다", async () => {
    const a = await hashPin("0420");
    const b = await hashPin("0420");
    expect(a).toMatch(/^scrypt\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
    expect(a).not.toContain("0420");
  });

  it("맞는 PIN은 true, 틀린 PIN은 false", async () => {
    const h = await hashPin("0420");
    expect(await verifyPin("0420", h)).toBe(true);
    expect(await verifyPin("0421", h)).toBe(false);
    expect(await verifyPin("420", h)).toBe(false);
  });

  it("형식이 이상한 저장값은 예외 없이 false", async () => {
    for (const bad of ["", "plain", "scrypt$a$b", "bcrypt$x$y", "scrypt$$", (await hashPin("1")) + "$x"]) {
      expect(await verifyPin("1234", bad)).toBe(false);
    }
  });

  it("가짜 해시(없는 학번용)는 형식이 맞아 scrypt를 실제로 돌리고, 흔한 PIN과 맞지 않는다", async () => {
    expect(DUMMY_PIN_HASH).toMatch(/^scrypt\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{43}$/);
    for (const pin of ["0000", "1234", "9999"]) expect(await verifyPin(pin, DUMMY_PIN_HASH)).toBe(false);
  });
});
