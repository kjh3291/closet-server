import { beforeEach, describe, expect, it, vi } from "vitest";
import { state } from "./setup";
import { adminAuth, ADMIN, createFakeDb, req } from "./fake-db";
import { buildDailyStats, dateRange, kstDayBoundsUtc } from "@/lib/admin2/stats";

vi.mock("@/lib/db", async (orig) => {
  const actual = await orig<typeof import("@/lib/db")>();
  const { state } = await import("./setup");
  return { ...actual, db: () => state.fake.client };
});

import { GET } from "@/app/v1/admin/stats/route";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const T = "33333333-3333-4333-8333-333333333333"; // 테스트 계정

beforeEach(() => {
  state.fake = createFakeDb({
    users: [
      { id: A, is_test: false },
      { id: B, is_test: false },
      { id: T, is_test: true },
    ],
    collections: [
      { id: "c1", user_id: A, kst_day: "2026-12-01" },
      { id: "c2", user_id: A, kst_day: "2026-12-01" },
      { id: "c3", user_id: B, kst_day: "2026-12-01" },
      { id: "c4", user_id: T, kst_day: "2026-12-01" },
      { id: "c5", user_id: T, kst_day: "2026-12-02" },
      { id: "c6", user_id: A, kst_day: "2026-12-03" },
      { id: "c7", user_id: A, kst_day: "2026-11-30" }, // 범위 밖
    ],
    feedback: [
      { id: "f1", user_id: A, kst_day: "2026-12-01", band: "B3", feel: "COLD" },
      { id: "f2", user_id: B, kst_day: "2026-12-01", band: "B3", feel: "OK" },
      { id: "f3", user_id: T, kst_day: "2026-12-01", band: "B1", feel: "HOT" },
      { id: "f4", user_id: A, kst_day: "2026-12-03", band: "B2", feel: "HOT" },
    ],
    coupons: [
      // 2026-12-01 KST = 2026-11-30T15:00Z ~ 2026-12-01T15:00Z
      { id: "k1", user_id: A, created_at: "2026-11-30T15:00:00.000Z" },
      { id: "k2", user_id: B, created_at: "2026-12-01T14:59:59.000Z" },
      { id: "k3", user_id: T, created_at: "2026-12-01T01:00:00.000Z" },
      { id: "k4", user_id: A, created_at: "2026-12-01T15:00:00.000Z" }, // 12-02 KST
      { id: "k5", user_id: A, created_at: "2026-11-30T14:59:59.000Z" }, // 11-30 KST, 범위 밖
    ],
  });
  adminAuth(state.fake);
});

const get = (qs: string) => GET(req(`/v1/admin/stats${qs}`, { headers: ADMIN }));

describe("B7 통계", () => {
  it("범위 안 날짜를 모두(0인 날 포함), 테스트 계정 제외", async () => {
    const res = await get("?from=2026-12-01&to=2026-12-04");
    expect(res.status).toBe(200);
    expect((await res.json()).daily).toEqual([
      { date: "2026-12-01", collections: 3, active_users: 2, feedback: { B3: { COLD: 1, OK: 1, HOT: 0 } }, coupons_issued: 2 },
      { date: "2026-12-02", collections: 0, active_users: 0, feedback: {}, coupons_issued: 1 },
      { date: "2026-12-03", collections: 1, active_users: 1, feedback: { B2: { COLD: 0, OK: 0, HOT: 1 } }, coupons_issued: 0 },
      { date: "2026-12-04", collections: 0, active_users: 0, feedback: {}, coupons_issued: 0 },
    ]);
  });

  it("하루만", async () => {
    const body = await (await get("?from=2026-12-02&to=2026-12-02")).json();
    expect(body.daily).toHaveLength(1);
  });

  it("from > to, 날짜 형식 아님, 빠짐 → 400", async () => {
    for (const qs of ["?from=2026-12-05&to=2026-12-01", "?from=2026-12-01", "?from=12/01&to=2026-12-02", "?from=2026-02-30&to=2026-03-01"]) {
      const res = await get(qs);
      expect(res.status, qs).toBe(400);
      expect((await res.json()).error.code).toBe("INVALID_FIELD");
    }
  });

  it("62일까지는 되고 63일이면 400", async () => {
    expect((await get("?from=2026-10-01&to=2026-12-01")).status).toBe(200); // 62일
    expect((await get("?from=2026-09-30&to=2026-12-01")).status).toBe(400); // 63일
  });

  it("관리자 아니면 401", async () => {
    expect((await GET(req("/v1/admin/stats?from=2026-12-01&to=2026-12-01"))).status).toBe(401);
  });
});

describe("B7 도우미", () => {
  it("dateRange는 월·연 경계를 넘는다", () => {
    expect(dateRange("2026-12-30", "2027-01-02")).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  });

  it("한국 날짜 경계를 UTC로", () => {
    expect(kstDayBoundsUtc("2026-12-01", "2026-12-01")).toEqual({ gte: "2026-11-30T15:00:00.000Z", lt: "2026-12-01T15:00:00.000Z" });
  });

  it("feedback 키는 B1→B6 순서", () => {
    const [d] = buildDailyStats({
      from: "2026-12-01",
      to: "2026-12-01",
      testUserIds: new Set(),
      collections: [],
      feedback: [
        { user_id: "x", kst_day: "2026-12-01", band: "B5", feel: "OK" },
        { user_id: "y", kst_day: "2026-12-01", band: "B2", feel: "OK" },
      ],
      coupons: [],
    });
    expect(Object.keys(d!.feedback)).toEqual(["B2", "B5"]);
  });
});
