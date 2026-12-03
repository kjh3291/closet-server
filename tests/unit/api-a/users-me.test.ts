import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/errors";
import { hashToken } from "@/lib/auth";
import { USER_ID, req, user } from "./helpers";
import { rpcResult } from "../fake-point-balances";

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
  it("DB 함수 fn_point_balances를 그 사용자·한국 날짜로 한 번 부르고 값을 숫자로 돌려준다", async () => {
    const { ledgerSums } = await vi.importActual<typeof import("@/lib/user/queries")>("@/lib/user/queries");
    const calls: { name: string; args: unknown }[] = [];
    const fake = {
      rpc: (name: string, args: unknown) => {
        calls.push({ name, args });
        return rpcResult(() => ({ data: [{ user_id: USER_ID, balance: "700", today_collect: 100 }], error: null }));
      },
    } as unknown as NonNullable<Parameters<typeof ledgerSums>[2]>;
    expect(await ledgerSums(USER_ID, "2026-12-03", fake)).toEqual({ balance: 700, todayCollect: 100 });
    expect(calls).toEqual([{ name: "fn_point_balances", args: { p_user_ids: [USER_ID], p_kst_day: "2026-12-03" } }]);
  });

  it("원장이 없으면(행 없음) 0", async () => {
    const { ledgerSums } = await vi.importActual<typeof import("@/lib/user/queries")>("@/lib/user/queries");
    const fake = { rpc: () => rpcResult(() => ({ data: [], error: null })) } as unknown as NonNullable<
      Parameters<typeof ledgerSums>[2]
    >;
    expect(await ledgerSums(USER_ID, "2026-12-03", fake)).toEqual({ balance: 0, todayCollect: 0 });
  });

  it("DB 오류면 500", async () => {
    const { ledgerSums } = await vi.importActual<typeof import("@/lib/user/queries")>("@/lib/user/queries");
    const fake = { rpc: () => rpcResult(() => ({ data: null, error: { message: "boom" } })) } as unknown as NonNullable<
      Parameters<typeof ledgerSums>[2]
    >;
    await expect(ledgerSums(USER_ID, "2026-12-03", fake)).rejects.toMatchObject({ status: 500 });
  });
});
