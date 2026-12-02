import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/errors";
import { hashToken } from "@/lib/auth";
import { USER_ID, req, user } from "./helpers";

vi.mock("@/lib/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/auth")>()), requireUser: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: vi.fn(), callFn: vi.fn() }));
vi.mock("@/lib/user/queries");

const auth = await import("@/lib/auth");
const dbm = await import("@/lib/db");
const q = await import("@/lib/user/queries");
const A1 = await import("@/app/v1/users/route");
const A2 = await import("@/app/v1/me/profile/route");
const A3 = await import("@/app/v1/me/route");

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(auth.requireUser).mockResolvedValue(user());
});

describe("A1 POST /v1/users", () => {
  it("201 {user_id, token, default_items}, DB에는 토큰 해시만 넘긴다", async () => {
    vi.mocked(dbm.callFn).mockResolvedValue({
      status: 201,
      body: { user_id: USER_ID, default_items: ["coat_wool_01", "knit_basic_01"] },
    });
    const res = await A1.POST();
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(Object.keys(body)).toEqual(["user_id", "token", "default_items"]);
    expect(body.user_id).toBe(USER_ID);
    expect(body.token).toMatch(/^ck_[A-Za-z0-9_-]{43}$/);
    expect(body.default_items).toEqual(["coat_wool_01", "knit_basic_01"]);
    expect(dbm.callFn).toHaveBeenCalledWith("fn_create_user", { p_token_hash: hashToken(body.token) });
  });

  it("DB 응답 모양이 다르면 500", async () => {
    vi.mocked(dbm.callFn).mockResolvedValue({ status: 201, body: { user_id: 1 } });
    const res = await A1.POST();
    expect(res.status).toBe(500);
    expect((await res.json()).error.code).toBe("INTERNAL");
  });
});

describe("A2 PUT /v1/me/profile", () => {
  it("200 저장값과 bmi_offset_c", async () => {
    const res = await A2.PUT(req("/v1/me/profile", { method: "PUT", body: { bmi_band: "HEAVY", styles: ["STREET"] } }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ bmi_band: "HEAVY", styles: ["STREET"], bmi_offset_c: 1 });
    expect(q.updateProfile).toHaveBeenCalledWith(USER_ID, "HEAVY", ["STREET"]);
  });

  it.each([
    [{ bmi_band: "HEAVY", styles: [] }],
    [{ bmi_band: "HEAVY", styles: ["STREET", "STREET"] }],
    [{ bmi_band: "FAT", styles: ["STREET"] }],
    [{ styles: ["STREET"] }],
  ])("형식이 틀리면 400 INVALID_FIELD: %j", async (body) => {
    const res = await A2.PUT(req("/v1/me/profile", { method: "PUT", body }));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("INVALID_FIELD");
    expect(q.updateProfile).not.toHaveBeenCalled();
  });

  it("토큰이 틀리면 본문 검사보다 먼저 401", async () => {
    vi.mocked(auth.requireUser).mockRejectedValue(new ApiError("UNAUTHORIZED"));
    const res = await A2.PUT(req("/v1/me/profile", { method: "PUT", raw: "{bad" }));
    expect(res.status).toBe(401);
  });
});

describe("A3 GET /v1/me", () => {
  it("잔액·오늘 수집 합계·한도(DB 값)·오늘 피드백 여부", async () => {
    vi.mocked(q.ledgerSums).mockResolvedValue({ balance: 1350, todayCollect: 200 });
    vi.mocked(q.dailyCap).mockResolvedValue(500); // 300이 코드에 박혀 있지 않은지
    vi.mocked(q.feedbackDoneOn).mockResolvedValue(true);
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-02T16:00:00Z")); // 한국 12/3 01:00
    try {
      const res = await A3.GET(req("/v1/me"));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        user_id: USER_ID,
        bmi_band: "THIN",
        styles: ["MINIMAL", "CASUAL"],
        bmi_offset_c: -1,
        feedback_offset_c: -0.5,
        request_offset_c: 0,
        balance: 1350,
        today_collect_points: 200,
        daily_cap: 500,
        today_feedback_done: true,
      });
      expect(q.ledgerSums).toHaveBeenCalledWith(USER_ID, "2026-12-03");
      expect(q.feedbackDoneOn).toHaveBeenCalledWith(USER_ID, "2026-12-03");
    } finally {
      vi.useRealTimers();
    }
  });

  it("시작 설정 전: bmi_band null, styles [], bmi_offset_c 0", async () => {
    vi.mocked(auth.requireUser).mockResolvedValue(user({ bmi_band: null, styles: [], feedback_offset_c: 0 }));
    vi.mocked(q.ledgerSums).mockResolvedValue({ balance: 0, todayCollect: 0 });
    vi.mocked(q.dailyCap).mockResolvedValue(300);
    vi.mocked(q.feedbackDoneOn).mockResolvedValue(false);
    const body = await (await A3.GET(req("/v1/me"))).json();
    expect(body.bmi_band).toBeNull();
    expect(body.styles).toEqual([]);
    expect(body.bmi_offset_c).toBe(0);
    expect(body.today_feedback_done).toBe(false);
  });

  it("401", async () => {
    vi.mocked(auth.requireUser).mockRejectedValue(new ApiError("UNAUTHORIZED"));
    expect((await A3.GET(req("/v1/me"))).status).toBe(401);
  });
});

describe("queries.ledgerSums (가짜 supabase)", () => {
  it("전체 합계와 오늘 COLLECT만 더하고, 1000행 넘으면 나눠 읽는다", async () => {
    const { ledgerSums } = await vi.importActual<typeof import("@/lib/user/queries")>("@/lib/user/queries");
    const rows = [
      ...Array.from({ length: 1000 }, (_, i) => ({ id: i, amount: 1, reason: "FEEDBACK", kst_day: "2026-12-01" })),
      { id: 1000, amount: 100, reason: "COLLECT", kst_day: "2026-12-03" },
      { id: 1001, amount: 100, reason: "COLLECT", kst_day: "2026-12-02" },
      { id: 1002, amount: -500, reason: "REDEEM", kst_day: "2026-12-03" },
    ];
    const ranges: [number, number][] = [];
    const builder = {
      select: () => builder,
      eq: () => builder,
      order: () => builder,
      range: (a: number, b: number) => {
        ranges.push([a, b]);
        return Promise.resolve({ data: rows.slice(a, b + 1), error: null });
      },
    };
    const fake = { from: () => builder } as unknown as NonNullable<Parameters<typeof ledgerSums>[2]>;
    expect(await ledgerSums(USER_ID, "2026-12-03", fake)).toEqual({ balance: 1000 + 100 + 100 - 500, todayCollect: 100 });
    expect(ranges).toEqual([[0, 999], [1000, 1999]]);
  });
});
