// A7·A12·A14: 검증 후 DB 함수를 부르고 {status, body}를 그대로 내보낸다
import { beforeEach, describe, expect, it, vi } from "vitest";
import { callFn } from "./mocks";
import { read, send, USER_ID } from "./setup";

vi.mock("@/lib/db", async () => {
  const m = await import("./mocks");
  return { db: () => null, callFn: m.callFn };
});
vi.mock("@/lib/auth", async () => ({ requireUser: (await import("./mocks")).requireUser }));

const { POST: feedback } = await import("@/app/v1/feedback/route");
const { POST: redeem } = await import("@/app/v1/redemptions/route");
const { POST: request } = await import("@/app/v1/requests/route");

const RID = "3f1c2b8e-4a5d-4e6f-9a7b-8c9d0e1f2a3b";

beforeEach(() => callFn.mockReset());

describe("A7 POST /v1/feedback", () => {
  it("정상: fn_feedback 인자와 200 본문", async () => {
    callFn.mockResolvedValue({ status: 200, body: { feedback_offset_c: -0.5, points_earned: 20 } });
    const r = await read(await feedback(send("POST", "/v1/feedback", { feel: "COLD", band: "B3", feel_temp_c: 1.6 })));
    expect(r).toEqual({ status: 200, body: { feedback_offset_c: -0.5, points_earned: 20 } });
    expect(callFn).toHaveBeenCalledWith("fn_feedback", {
      p_user_id: USER_ID,
      p_feel: "COLD",
      p_band: "B3",
      p_feel_temp_c: 1.6,
    });
  });

  it("band null(추천 NONE) → 400 INVALID_FIELD, DB 함수를 부르지 않는다", async () => {
    const r = await read(await feedback(send("POST", "/v1/feedback", { feel: "OK", band: null, feel_temp_c: 1 })));
    expect(r.status).toBe(400);
    expect((r.body.error as { code: string }).code).toBe("INVALID_FIELD");
    expect(callFn).not.toHaveBeenCalled();
  });

  it("feel_temp_c null → 400", async () => {
    const r = await read(await feedback(send("POST", "/v1/feedback", { feel: "OK", band: "B2", feel_temp_c: null })));
    expect(r.status).toBe(400);
  });

  it("같은 날 두 번째 → fn의 409를 그대로", async () => {
    const body = { error: { code: "FEEDBACK_ALREADY_DONE", message: "오늘은 이미 피드백을 보냈어요" } };
    callFn.mockResolvedValue({ status: 409, body });
    const r = await read(await feedback(send("POST", "/v1/feedback", { feel: "HOT", band: "B6", feel_temp_c: 20 })));
    expect(r).toEqual({ status: 409, body });
  });

  it("토큰 없음 → 401", async () => {
    const req = new Request("http://localhost/v1/feedback", { method: "POST", body: "{}" });
    expect((await feedback(req)).status).toBe(401);
  });
});

describe("A12 POST /v1/redemptions", () => {
  it("201 그대로, 인자 p_ 접두사", async () => {
    const body = { coupon_id: RID, code: "7KQ2M9XA", reward_name: "학생식당 아침밥", expires_at: "2026-12-10T14:59:59Z", balance: 350 };
    callFn.mockResolvedValue({ status: 201, body });
    const r = await read(await redeem(send("POST", "/v1/redemptions", { request_id: RID, reward_id: 1 })));
    expect(r).toEqual({ status: 201, body });
    expect(callFn).toHaveBeenCalledWith("fn_redeem", { p_user_id: USER_ID, p_request_id: RID, p_reward_id: 1 });
  });

  it("잔액 부족 409·없는 품목 404를 그대로", async () => {
    for (const [status, code] of [
      [409, "INSUFFICIENT_POINTS"],
      [404, "NOT_FOUND"],
    ] as const) {
      callFn.mockResolvedValueOnce({ status, body: { error: { code, message: "x" } } });
      const r = await read(await redeem(send("POST", "/v1/redemptions", { request_id: RID, reward_id: 9 })));
      expect(r.status).toBe(status);
      expect((r.body.error as { code: string }).code).toBe(code);
    }
  });

  it("request_id가 UUID가 아니면 400", async () => {
    const r = await read(await redeem(send("POST", "/v1/redemptions", { request_id: "x", reward_id: 1 })));
    expect(r.status).toBe(400);
    expect(callFn).not.toHaveBeenCalled();
  });
});

describe("A14 POST /v1/requests", () => {
  it("message 없으면 p_message null", async () => {
    callFn.mockResolvedValue({ status: 201, body: { status: "AUTO_APPLIED", request_offset_c: -0.5 } });
    const r = await read(await request(send("POST", "/v1/requests", { request_id: RID, request_type: "COLD_SENSITIVE" })));
    expect(r).toEqual({ status: 201, body: { status: "AUTO_APPLIED", request_offset_c: -0.5 } });
    expect(callFn).toHaveBeenCalledWith("fn_request", {
      p_user_id: USER_ID,
      p_request_id: RID,
      p_request_type: "COLD_SENSITIVE",
      p_message: null,
    });
  });

  it("message 100자는 통과, 101자는 400", async () => {
    callFn.mockResolvedValue({ status: 201, body: { status: "PENDING", request_offset_c: 0 } });
    const ok = await request(send("POST", "/v1/requests", { request_id: RID, request_type: "HOT_SENSITIVE", message: "가".repeat(100) }));
    expect(ok.status).toBe(201);
    const bad = await request(send("POST", "/v1/requests", { request_id: RID, request_type: "HOT_SENSITIVE", message: "가".repeat(101) }));
    expect(bad.status).toBe(400);
    expect(callFn).toHaveBeenCalledTimes(1);
  });

  it("한도 초과 409를 그대로", async () => {
    const body = { error: { code: "REQUEST_LIMIT_EXCEEDED", message: "이번 주 요청 횟수를 다 썼어요" } };
    callFn.mockResolvedValue({ status: 409, body });
    const r = await read(await request(send("POST", "/v1/requests", { request_id: RID, request_type: "COLD_SENSITIVE" })));
    expect(r).toEqual({ status: 409, body });
  });
});
