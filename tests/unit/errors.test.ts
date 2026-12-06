import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ApiError, DEFAULT_MESSAGE, ERROR_CODES, STATUS, errorResponse, handle } from "@/lib/errors";

// openapi v0.3.0 components/schemas/Error.properties.error.properties.code.enum (closet-project api/openapi.yaml)
// openapi가 바뀌면 이 목록과 src/lib/errors.ts를 같이 고친다.
const OPENAPI_ERROR_ENUM = [
  "INVALID_FIELD", "OUT_OF_RANGE", "STALE_PACKET", "UNAUTHORIZED", "FORBIDDEN",
  "UNKNOWN_SENSOR", "NOT_FOUND", "REQUEST_ID_CONFLICT", "FEEDBACK_ALREADY_DONE",
  "INSUFFICIENT_POINTS", "OUT_OF_STOCK", "REQUEST_LIMIT_EXCEEDED", "REQUEST_DISABLED",
  "REQUEST_ALREADY_REVIEWED", "STUDENT_ID_TAKEN", "SENSOR_READ_FAIL", "WEAK_SIGNAL", "LOGIN_LOCKED", "INTERNAL",
];

// openapi components/responses 설명의 코드 ↔ 상태
const EXPECTED_STATUS: Record<string, number> = {
  INVALID_FIELD: 400, OUT_OF_RANGE: 400, STALE_PACKET: 400,
  UNAUTHORIZED: 401, FORBIDDEN: 403,
  UNKNOWN_SENSOR: 404, NOT_FOUND: 404,
  REQUEST_ID_CONFLICT: 409, FEEDBACK_ALREADY_DONE: 409, INSUFFICIENT_POINTS: 409, OUT_OF_STOCK: 409,
  REQUEST_LIMIT_EXCEEDED: 409, REQUEST_DISABLED: 409, REQUEST_ALREADY_REVIEWED: 409, STUDENT_ID_TAKEN: 409,
  SENSOR_READ_FAIL: 422, WEAK_SIGNAL: 422,
  LOGIN_LOCKED: 429,
  INTERNAL: 500,
};

describe("errors", () => {
  it("코드 목록이 openapi enum과 같다", () => {
    expect([...ERROR_CODES]).toEqual(OPENAPI_ERROR_ENUM);
    expect(Object.keys(STATUS).sort()).toEqual([...OPENAPI_ERROR_ENUM].sort());
    expect(Object.keys(DEFAULT_MESSAGE).sort()).toEqual([...OPENAPI_ERROR_ENUM].sort());
  });

  it("코드별 HTTP 상태가 openapi responses와 같다", () => {
    expect(STATUS).toEqual(EXPECTED_STATUS);
  });

  it("기본 메시지는 모두 비어 있지 않다", () => {
    for (const code of ERROR_CODES) expect(DEFAULT_MESSAGE[code].length).toBeGreaterThan(0);
  });

  it("errorResponse는 openapi Error 형식", async () => {
    const res = errorResponse("WEAK_SIGNAL");
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: { code: "WEAK_SIGNAL", message: "센서에 더 가까이 가 주세요" } });
    const custom = errorResponse("INVALID_FIELD", "sensor_id가 없습니다");
    expect(await custom.json()).toEqual({ error: { code: "INVALID_FIELD", message: "sensor_id가 없습니다" } });
  });

  it("handle: ApiError는 그 코드로, 모르는 오류는 내용 없이 500 INTERNAL", async () => {
    const quiet = console.error;
    console.error = () => {};
    try {
      const a = await handle(async () => {
        throw new ApiError("OUT_OF_STOCK");
      })();
      expect(a.status).toBe(409);
      expect(await a.json()).toEqual({ error: { code: "OUT_OF_STOCK", message: DEFAULT_MESSAGE.OUT_OF_STOCK } });

      const b = await handle(async () => {
        throw new Error("relation users does not exist / SUPABASE_SECRET_KEY=sb_secret_x");
      })();
      expect(b.status).toBe(500);
      const text = await b.text();
      expect(JSON.parse(text)).toEqual({ error: { code: "INTERNAL", message: DEFAULT_MESSAGE.INTERNAL } });
      expect(text).not.toContain("relation");
      expect(text).not.toContain("sb_secret");
    } finally {
      console.error = quiet;
    }
  });

  it("handle은 인자를 그대로 넘긴다", async () => {
    const h = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) =>
      Response.json({ url: req.url, id: (await ctx.params).id }),
    );
    const res = await h(new Request("http://x/v1/a"), { params: Promise.resolve({ id: "7" }) });
    expect(await res.json()).toEqual({ url: "http://x/v1/a", id: "7" });
  });
});

describe("DB 함수와 같은 문구", () => {
  // 마이그레이션의 jsonb_build_object('code', 'X', 'message', '...')를 전부 뽑아 서버 기본 문구와 비교한다
  const dir = new URL("../../supabase/migrations/", import.meta.url);
  const pairs = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .flatMap((f) =>
      [...readFileSync(new URL(f, dir), "utf8").matchAll(/'code',\s*'([A-Z_]+)',\s*'message',\s*'([^']+)'/g)].map((m) => ({
        file: f,
        code: m[1]!,
        message: m[2]!,
      })),
    );

  // 상황마다 무엇이 틀렸는지 알려 주는 코드는 DB 문구가 여러 개라 기본 문구와 같을 수 없다
  const PER_CASE: Record<string, string> = {
    INVALID_FIELD: "어느 필드가 틀렸는지 문구마다 다르다",
    NOT_FOUND: "무엇이 없는지(쿠폰 품목·요청) 문구마다 다르다",
  };

  it("마이그레이션에서 코드·문구 쌍을 찾는다(정규식이 깨지면 여기서 걸린다)", () => {
    expect(pairs.length).toBeGreaterThanOrEqual(15);
    expect(pairs.some((p) => p.code === "REQUEST_ID_CONFLICT")).toBe(true);
  });

  it("DB 함수가 돌려주는 코드는 모두 서버에 있는 코드다", () => {
    for (const p of pairs) expect(Object.keys(DEFAULT_MESSAGE), `${p.file}: ${p.code}`).toContain(p.code);
  });

  it("상황별 코드를 빼면 DB 문구와 서버 기본 문구가 같다", () => {
    for (const p of pairs) {
      if (p.code in PER_CASE) continue;
      expect(p.message, `${p.file}: ${p.code}`).toBe(DEFAULT_MESSAGE[p.code as keyof typeof DEFAULT_MESSAGE]);
    }
  });
});
