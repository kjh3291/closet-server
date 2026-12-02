// A15 GET /v1/requests
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./fake-db";
import { user } from "./mocks";
import { get, OTHER_ID, read, state, USER_ID } from "./setup";

vi.mock("@/lib/db", async () => {
  const s = await import("./setup");
  const m = await import("./mocks");
  return { db: () => s.state.fake, callFn: m.callFn };
});
vi.mock("@/lib/auth", async () => ({ requireUser: (await import("./mocks")).requireUser }));

const { GET: list } = await import("@/app/v1/requests/route");

// 2026-12-02(수) 12:00 KST. 이번 주 시작 = 2026-11-30(월) 00:00 KST = 2026-11-29T15:00:00Z
const NOW = "2026-12-02T03:00:00Z";

const req = (id: number, request_type: string, status: string, created_at: string, user_id = USER_ID) => ({
  id,
  user_id,
  request_type,
  status,
  reason_code:
    status === "REJECTED" ? "REQUEST_LIMIT_EXCEEDED" : "NONE",
  created_at,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
  user.request_offset_c = -0.5;
  state.fake = new FakeDb({
    request_rules: [
      { request_type: "HOT_SENSITIVE", enabled: false, delta_c: "0.5", weekly_limit: "2", auto_apply: true, guide_text: "더위", updated_by: null, updated_at: "x" },
      { request_type: "COLD_SENSITIVE", enabled: true, delta_c: "-0.5", weekly_limit: 2, auto_apply: true, guide_text: "추위", updated_by: "a@b.c", updated_at: "x" },
    ],
    user_requests: [
      req(1, "COLD_SENSITIVE", "AUTO_APPLIED", "2026-11-29T14:59:59+00:00"), // 지난주(일 23:59:59 KST) → 세지 않음
      req(2, "COLD_SENSITIVE", "AUTO_APPLIED", "2026-11-29T15:00:00+00:00"), // 이번 주 첫 순간 → 센다
      req(3, "COLD_SENSITIVE", "REJECTED", "2026-11-30T01:00:00+00:00"), // 거절 → 세지 않음
      req(4, "HOT_SENSITIVE", "PENDING", "2026-12-01T01:00:00.654321+00:00"),
      req(5, "HOT_SENSITIVE", "APPROVED", "2026-12-01T02:00:00+00:00"),
      req(6, "COLD_SENSITIVE", "AUTO_APPLIED", "2026-12-01T03:00:00+00:00", OTHER_ID), // 다른 사용자
    ],
  });
});
afterEach(() => vi.useRealTimers());

describe("A15 GET /v1/requests", () => {
  it("모양과 값", async () => {
    const r = await read(await list(get("/v1/requests")));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      request_offset_c: -0.5,
      quota: [
        { request_type: "COLD_SENSITIVE", enabled: true, weekly_limit: 2, remaining_this_week: 1, guide_text: "추위" },
        { request_type: "HOT_SENSITIVE", enabled: false, weekly_limit: 2, remaining_this_week: 0, guide_text: "더위" },
      ],
      items: [
        { id: 5, request_type: "HOT_SENSITIVE", status: "APPROVED", reason_code: "NONE", created_at: "2026-12-01T02:00:00Z" },
        { id: 4, request_type: "HOT_SENSITIVE", status: "PENDING", reason_code: "NONE", created_at: "2026-12-01T01:00:00Z" },
        { id: 3, request_type: "COLD_SENSITIVE", status: "REJECTED", reason_code: "REQUEST_LIMIT_EXCEEDED", created_at: "2026-11-30T01:00:00Z" },
        { id: 2, request_type: "COLD_SENSITIVE", status: "AUTO_APPLIED", reason_code: "NONE", created_at: "2026-11-29T15:00:00Z" },
        { id: 1, request_type: "COLD_SENSITIVE", status: "AUTO_APPLIED", reason_code: "NONE", created_at: "2026-11-29T14:59:59Z" },
      ],
    });
  });

  it("거절된 요청만 있으면 남은 횟수는 그대로", async () => {
    state.fake!.tables.user_requests = [
      req(1, "COLD_SENSITIVE", "REJECTED", "2026-12-01T00:00:00+00:00"),
      req(2, "COLD_SENSITIVE", "REJECTED", "2026-12-01T01:00:00+00:00"),
    ];
    const r = await read(await list(get("/v1/requests")));
    const q = r.body.quota as { request_type: string; remaining_this_week: number }[];
    expect(q.find((x) => x.request_type === "COLD_SENSITIVE")!.remaining_this_week).toBe(2);
  });

  it("한도보다 많이 썼어도 0 아래로 내려가지 않는다 (한도를 줄인 경우)", async () => {
    state.fake!.tables.request_rules![1]!.weekly_limit = 0;
    const r = await read(await list(get("/v1/requests")));
    const q = r.body.quota as { request_type: string; remaining_this_week: number }[];
    expect(q.find((x) => x.request_type === "COLD_SENSITIVE")!.remaining_this_week).toBe(0);
  });

  it("요청이 없으면 빈 목록과 전체 한도", async () => {
    state.fake!.tables.user_requests = [];
    user.request_offset_c = 0;
    const r = await read(await list(get("/v1/requests")));
    expect(r.body.items).toEqual([]);
    expect(r.body.request_offset_c).toBe(0);
    expect((r.body.quota as { remaining_this_week: number }[]).map((q) => q.remaining_this_week)).toEqual([2, 2]);
  });

  it("토큰 없음 → 401", async () => {
    expect((await list(get("/v1/requests", false))).status).toBe(401);
  });
});
