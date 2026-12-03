// A10 GET /v1/points · A11 GET /v1/rewards · A13 GET /v1/coupons
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./fake-db";
import { get, OTHER_ID, read, state, USER_ID } from "./setup";

vi.mock("@/lib/db", async () => {
  const s = await import("./setup");
  const m = await import("./mocks");
  return { db: () => s.state.fake, callFn: m.callFn };
});
vi.mock("@/lib/auth", async () => ({ requireUser: (await import("./mocks")).requireUser }));

const { GET: points } = await import("@/app/v1/points/route");
const { GET: rewards } = await import("@/app/v1/rewards/route");
const { GET: coupons } = await import("@/app/v1/coupons/route");

const C1 = "aaaaaaaa-0000-4000-8000-000000000001";
const C2 = "aaaaaaaa-0000-4000-8000-000000000002";
const K1 = "bbbbbbbb-0000-4000-8000-000000000001";

function baseTables() {
  return {
    sensors: [
      { id: "S1", name: "사회과학대 입구" },
      { id: "S2", name: "중앙도서관" },
    ],
    collections: [
      { id: C1, user_id: USER_ID, sensor_id: "S1" },
      { id: C2, user_id: USER_ID, sensor_id: "S2" },
    ],
    rewards: [
      { id: 1, name: "학생식당 아침밥", cost: "1000", stock: 50, valid_days: 7, active: true },
      { id: 2, name: "단종 품목", cost: 500, stock: 0, valid_days: 3, active: false },
      { id: 3, name: "아메리카노", cost: 300, stock: "10", valid_days: "14", active: true },
    ],
    coupons: [
      { id: K1, user_id: USER_ID, reward_id: 2, code: "AAAA1111", status: "ISSUED", expires_at: "2026-11-20T14:59:59+00:00", created_at: "2026-11-13T01:00:00.123456+00:00" },
    ],
    point_ledger: [
      { id: 1, user_id: USER_ID, amount: 100, reason: "COLLECT", ref_id: C1, created_at: "2026-11-10T01:00:00.5+00:00" },
      { id: 2, user_id: USER_ID, amount: "20", reason: "FEEDBACK", ref_id: "f1", created_at: "2026-11-11T01:00:00+00:00" },
      { id: "3", user_id: USER_ID, amount: 100, reason: "COLLECT", ref_id: C2, created_at: "2026-11-12T01:00:00+00:00" },
      { id: 4, user_id: USER_ID, amount: -500, reason: "REDEEM", ref_id: K1, created_at: "2026-11-13T01:00:00+00:00" },
      { id: 5, user_id: OTHER_ID, amount: 9999, reason: "COLLECT", ref_id: null, created_at: "2026-11-14T01:00:00+00:00" },
    ],
  };
}

beforeEach(() => {
  state.fake = new FakeDb(baseTables());
});

describe("A10 GET /v1/points", () => {
  it("잔액·최신순 내역·한국어 설명, 명세 필드만", async () => {
    const r = await read(await points(get("/v1/points")));
    expect(r.status).toBe(200);
    expect(r.body.balance).toBe(-280);
    expect(r.body.history).toEqual([
      { id: 4, amount: -500, reason: "REDEEM", description: "단종 품목 교환", ref_id: K1, created_at: "2026-11-13T01:00:00Z" },
      { id: 3, amount: 100, reason: "COLLECT", description: "중앙도서관 센서 수집", ref_id: C2, created_at: "2026-11-12T01:00:00Z" },
      { id: 2, amount: 20, reason: "FEEDBACK", description: "체감 피드백", ref_id: "f1", created_at: "2026-11-11T01:00:00Z" },
      { id: 1, amount: 100, reason: "COLLECT", description: "사회과학대 입구 센서 수집", ref_id: C1, created_at: "2026-11-10T01:00:00Z" },
    ]);
  });

  it("이름 조회는 표마다 한 번 (행마다 조회하지 않음)", async () => {
    await points(get("/v1/points"));
    const f = state.fake!;
    expect(f.callsTo("collections")).toBe(1);
    expect(f.callsTo("sensors")).toBe(1);
    expect(f.callsTo("coupons")).toBe(1);
    expect(f.callsTo("rewards")).toBe(1);
  });

  it("이름을 못 찾으면 기본 문구", async () => {
    state.fake!.tables.sensors = [];
    state.fake!.tables.coupons = [];
    const r = await read(await points(get("/v1/points")));
    const d = (r.body.history as { description: string }[]).map((h) => h.description);
    expect(d).toEqual(["쿠폰 교환", "센서 수집", "체감 피드백", "센서 수집"]);
  });

  it("limit: 기본 50, 지정값 적용, 200 초과·0·문자는 400", async () => {
    const many = Array.from({ length: 260 }, (_, i) => ({
      id: 100 + i,
      user_id: USER_ID,
      amount: 20,
      reason: "FEEDBACK",
      ref_id: null,
      created_at: new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString(),
    }));
    state.fake!.tables.point_ledger = many;
    const def = await read(await points(get("/v1/points")));
    expect(def.body.history).toHaveLength(50);
    expect((def.body.history as { id: number }[])[0]!.id).toBe(359);
    expect(def.body.balance).toBe(260 * 20); // 잔액은 limit과 상관없이 전체 합계
    const two = await read(await points(get("/v1/points?limit=2")));
    expect(two.body.history).toHaveLength(2);
    const max = await read(await points(get("/v1/points?limit=200")));
    expect(max.body.history).toHaveLength(200);
    for (const q of ["201", "0", "abc"]) {
      expect((await points(get(`/v1/points?limit=${q}`))).status).toBe(400);
    }
  });

  it("잔액은 원장이 1000행을 넘어도 전체 합계(DB 함수 fn_point_balances)", async () => {
    state.fake!.tables.point_ledger = Array.from({ length: 2500 }, (_, i) => ({
      id: i + 1,
      user_id: USER_ID,
      amount: 1,
      reason: "FEEDBACK",
      ref_id: null,
      created_at: "2026-11-01T00:00:00+00:00",
    }));
    const r = await read(await points(get("/v1/points?limit=1")));
    expect(r.body.balance).toBe(2500);
  });

  it("ref_id가 없는 행은 null로 내보낸다(명세 nullable)", async () => {
    state.fake!.tables.point_ledger = [
      { id: 9, user_id: USER_ID, amount: 20, reason: "FEEDBACK", ref_id: null, created_at: "2026-11-11T01:00:00+00:00" },
    ];
    const r = await read(await points(get("/v1/points")));
    expect(r.body.history).toEqual([
      { id: 9, amount: 20, reason: "FEEDBACK", description: "체감 피드백", ref_id: null, created_at: "2026-11-11T01:00:00Z" },
    ]);
  });

  it("내역이 limit 안에 다 들어오면 잔액은 내역 합이고 DB 함수를 부르지 않는다(내역과 항상 일치)", async () => {
    const r = await read(await points(get("/v1/points")));
    const sum = (r.body.history as { amount: number }[]).reduce((a, h) => a + h.amount, 0);
    expect(r.body.balance).toBe(sum);
    expect(state.fake!.callsTo("rpc:fn_point_balances")).toBe(0);
  });

  it("내역이 잘리면(받은 행 < 전체 행) DB 함수로 전체 합계", async () => {
    await points(get("/v1/points?limit=2"));
    expect(state.fake!.callsTo("rpc:fn_point_balances")).toBe(1);
  });

  it("내역 수가 limit과 딱 같아도 전체를 다 받았으면 내역 합(DB 함수 안 부름)", async () => {
    const all = (state.fake!.tables.point_ledger ?? []).filter((r) => r.user_id === USER_ID).length;
    const r = await read(await points(get(`/v1/points?limit=${all}`)));
    const sum = (r.body.history as { amount: number }[]).reduce((a, h) => a + h.amount, 0);
    expect((r.body.history as unknown[]).length).toBe(all);
    expect(r.body.balance).toBe(sum);
    expect(state.fake!.callsTo("rpc:fn_point_balances")).toBe(0);
  });

  it("max_rows가 limit보다 작아 내역이 잘려 와도 잔액은 전체 합계(DB 함수)", async () => {
    state.fake!.tables.point_ledger = Array.from({ length: 5 }, (_, i) => ({
      id: i + 1,
      user_id: USER_ID,
      amount: 10,
      reason: "FEEDBACK",
      ref_id: null,
      created_at: `2026-11-0${i + 1}T00:00:00+00:00`,
    }));
    state.fake!.maxRows = 3; // limit 50보다 작다 → 3행만 오지만 끝이 아니다
    const r = await read(await points(get("/v1/points?limit=50")));
    expect((r.body.history as unknown[]).length).toBe(3);
    expect(r.body.balance).toBe(50);
    expect(state.fake!.callsTo("rpc:fn_point_balances")).toBe(1);
  });

  it("내역이 없으면 0과 빈 배열", async () => {
    state.fake!.tables.point_ledger = [];
    expect((await read(await points(get("/v1/points")))).body).toEqual({ balance: 0, history: [] });
  });
});

describe("A11 GET /v1/rewards", () => {
  it("판매 중인 품목만, 숫자로", async () => {
    const r = await read(await rewards(get("/v1/rewards")));
    expect(r).toEqual({
      status: 200,
      body: {
        rewards: [
          { id: 1, name: "학생식당 아침밥", cost: 1000, stock: 50, valid_days: 7 },
          { id: 3, name: "아메리카노", cost: 300, stock: 10, valid_days: 14 },
        ],
      },
    });
  });

  it("토큰 없음 → 401", async () => {
    expect((await rewards(get("/v1/rewards", false))).status).toBe(401);
  });
});

describe("A13 GET /v1/coupons", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T00:00:00Z"));
    state.fake!.tables.coupons!.push(
      { id: "k2", user_id: USER_ID, reward_id: 1, code: "BBBB2222", status: "ISSUED", expires_at: "2026-12-08T14:59:59+00:00", created_at: "2026-11-30T03:00:00+00:00" },
      { id: "k3", user_id: USER_ID, reward_id: 3, code: "CCCC3333", status: "EXPIRED", expires_at: "2026-11-01T14:59:59+00:00", created_at: "2026-10-25T03:00:00+00:00" },
      { id: "k4", user_id: OTHER_ID, reward_id: 3, code: "DDDD4444", status: "ISSUED", expires_at: "2026-12-08T14:59:59+00:00", created_at: "2026-11-30T05:00:00+00:00" },
    );
  });
  afterEach(() => vi.useRealTimers());

  it("최신순, 지난 ISSUED는 EXPIRED로 보여준다, 명세 필드만", async () => {
    const r = await read(await coupons(get("/v1/coupons")));
    expect(r.body).toEqual({
      coupons: [
        { coupon_id: "k2", code: "BBBB2222", reward_name: "학생식당 아침밥", status: "ISSUED", expires_at: "2026-12-08T14:59:59Z", created_at: "2026-11-30T03:00:00Z" },
        { coupon_id: K1, code: "AAAA1111", reward_name: "단종 품목", status: "EXPIRED", expires_at: "2026-11-20T14:59:59Z", created_at: "2026-11-13T01:00:00Z" },
        { coupon_id: "k3", code: "CCCC3333", reward_name: "아메리카노", status: "EXPIRED", expires_at: "2026-11-01T14:59:59Z", created_at: "2026-10-25T03:00:00Z" },
      ],
    });
    // DB는 바꾸지 않는다 (C2 작업의 몫)
    expect(state.fake!.tables.coupons!.find((c) => c.id === K1)!.status).toBe("ISSUED");
    expect(state.fake!.callsTo("rewards")).toBe(1);
  });
});
