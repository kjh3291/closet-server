import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ApiError, DEFAULT_MESSAGE, ERROR_CODES, STATUS, errorResponse, handle } from "@/lib/errors";

// openapi v0.3.0 components/schemas/Error.properties.error.properties.code.enum (closet-project api/openapi.yaml)
// openapi가 바뀌면 이 목록과 src/lib/errors.ts를 같이 고친다.
const OPENAPI_ERROR_ENUM = [
  "INVALID_FIELD", "OUT_OF_RANGE", "STALE_PACKET", "UNAUTHORIZED", "FORBIDDEN",
  "UNKNOWN_SENSOR", "NOT_FOUND", "REQUEST_ID_CONFLICT", "FEEDBACK_ALREADY_DONE",
  "INSUFFICIENT_POINTS", "OUT_OF_STOCK", "REQUEST_LIMIT_EXCEEDED", "REQUEST_DISABLED",
  "REQUEST_ALREADY_REVIEWED", "SENSOR_READ_FAIL", "WEAK_SIGNAL", "INTERNAL",
];

// openapi components/responses 설명의 코드 ↔ 상태
const EXPECTED_STATUS: Record<string, number> = {
  INVALID_FIELD: 400, OUT_OF_RANGE: 400, STALE_PACKET: 400,
  UNAUTHORIZED: 401, FORBIDDEN: 403,
  UNKNOWN_SENSOR: 404, NOT_FOUND: 404,
  REQUEST_ID_CONFLICT: 409, FEEDBACK_ALREADY_DONE: 409, INSUFFICIENT_POINTS: 409, OUT_OF_STOCK: 409,
  REQUEST_LIMIT_EXCEEDED: 409, REQUEST_DISABLED: 409, REQUEST_ALREADY_REVIEWED: 409,
  SENSOR_READ_FAIL: 422, WEAK_SIGNAL: 422,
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
  it("REQUEST_ID_CONFLICT 문구가 DB 함수(fn_save_collection·fn_redeem·fn_request) 응답과 같다", () => {
    const sql = readFileSync("supabase/migrations/20261202000000_functions.sql", "utf8");
    const dbMessages = [...sql.matchAll(/'REQUEST_ID_CONFLICT', 'message', '([^']+)'/g)].map((m) => m[1]);
    expect(dbMessages.length).toBe(3);
    for (const m of dbMessages) expect(m).toBe(DEFAULT_MESSAGE.REQUEST_ID_CONFLICT);
  });
});
