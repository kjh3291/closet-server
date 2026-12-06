import { beforeEach, describe, expect, it, vi } from "vitest";
import { state } from "./setup";
import { adminAuth, ADMIN, createFakeDb, params, req } from "./fake-db";

vi.mock("@/lib/db", async (orig) => {
  const actual = await orig<typeof import("@/lib/db")>();
  const { state } = await import("./setup");
  return {
    ...actual,
    db: () => state.fake.client,
    callFn: (name: Parameters<typeof actual.callFn>[0], args: Record<string, unknown>) => actual.callFn(name, args, state.fake.client),
  };
});

import * as sensors from "@/app/v1/admin/sensors/route";
import * as users from "@/app/v1/admin/users/route";
import * as userPoints from "@/app/v1/admin/users/[id]/points/route";
import * as userCoupons from "@/app/v1/admin/users/[id]/coupons/route";
import * as rewards from "@/app/v1/admin/rewards/route";
import * as rewardOne from "@/app/v1/admin/rewards/[id]/route";
import * as rules from "@/app/v1/admin/request-rules/route";
import * as ruleOne from "@/app/v1/admin/request-rules/[type]/route";
import * as requests from "@/app/v1/admin/requests/route";
import * as review from "@/app/v1/admin/requests/[id]/review/route";

const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";
const T1 = "33333333-3333-4333-8333-333333333333";
const C1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CP1 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

beforeEach(() => {
  state.fake = createFakeDb({
    users: [
      { id: U1, student_id: "2021040030", is_test: false, created_at: "2026-11-01T00:00:00.123Z" },
      { id: U2, student_id: null, is_test: false, created_at: "2026-11-02T00:00:00Z" },
      { id: T1, student_id: null, is_test: true, created_at: "2026-11-03T00:00:00Z" },
    ],
    sensors: [
      { id: "S10", name: "도서관", active: true },
      { id: "S2", name: "사회과학대 입구", active: true },
      { id: "S3", name: "공대", active: true },
      { id: "S9", name: "철거됨", active: false },
    ],
    sensor_latest: [
      { sensor_id: "S2", temperature_c: "3.10", measured_at: new Date(Date.now() - 10 * 60_000).toISOString(), source: "APP" },
      { sensor_id: "S10", temperature_c: "-1.50", measured_at: new Date(Date.now() - 3 * 3600_000).toISOString(), source: "LAB" },
    ],
    sync_status: [{ id: 1, last_success_at: "2026-12-01T00:00:00Z", last_error: null, last_failure_at: null, dropped: { stale: 1, duplicate: 2, zero: 0, out_of_range: 0 } }],
    collections: [{ id: C1, user_id: U1, sensor_id: "S2", kst_day: "2026-11-20" }],
    point_ledger: [
      { id: 1, user_id: U1, amount: 100, reason: "COLLECT", ref_id: C1, created_at: "2026-12-01T01:00:00Z" },
      { id: 2, user_id: U1, amount: 50, reason: "FEEDBACK", ref_id: "fb-1", created_at: "2026-12-01T02:00:00Z" },
      { id: 3, user_id: U1, amount: -100, reason: "REDEEM", ref_id: CP1, created_at: "2026-12-01T03:00:00Z" },
      { id: 4, user_id: T1, amount: 100, reason: "COLLECT", ref_id: null, created_at: "2026-12-01T03:00:00Z" },
    ],
    coupons: [{ id: CP1, user_id: U1, reward_id: 1, status: "ISSUED", created_at: "2026-12-01T03:00:00Z" }],
    rewards: [
      { id: 1, name: "학생식당 아침밥", cost: 100, stock: 5, valid_days: 7, active: true },
      { id: 2, name: "커피", cost: 500, stock: 0, valid_days: 3, active: false },
    ],
    request_rules: [
      { request_type: "COLD_SENSITIVE", enabled: true, delta_c: "-0.5", weekly_limit: 2, auto_apply: true, guide_text: "추위", updated_by: null, updated_at: "2026-12-01T00:00:00.5+00:00" },
      { request_type: "HOT_SENSITIVE", enabled: true, delta_c: "0.5", weekly_limit: 2, auto_apply: true, guide_text: "더위", updated_by: null, updated_at: "2026-12-01T00:00:00Z" },
    ],
    user_requests: [
      { id: 7, user_id: U2, request_type: "HOT_SENSITIVE", message: null, status: "PENDING", created_at: "2026-12-01T05:00:00Z", response: {} },
      { id: 5, user_id: U1, request_type: "COLD_SENSITIVE", message: "추워요", status: "PENDING", created_at: "2026-12-01T04:00:00Z", response: {} },
      { id: 6, user_id: U1, request_type: "COLD_SENSITIVE", message: null, status: "APPROVED", created_at: "2026-12-01T03:00:00Z", response: {} },
    ],
  });
  adminAuth(state.fake);
});

describe("관리자 인증 (모든 B 라우트 공통)", () => {
  it("토큰이 없으면 401", async () => {
    const res = await rules.GET(req("/v1/admin/request-rules"));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: { code: "UNAUTHORIZED", message: expect.any(String) } });
  });

  it("user_metadata에만 admin이 있으면 403", async () => {
    const res = await users.GET(req("/v1/admin/users", { headers: { authorization: "Bearer usermeta-jwt" } }));
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("FORBIDDEN");
  });

  it("app_metadata.role=admin이면 200", async () => {
    const res = await rules.GET(req("/v1/admin/request-rules", { headers: ADMIN }));
    expect(res.status).toBe(200);
  });

  it("인증 실패면 DB를 건드리지 않는다", async () => {
    await rewards.POST(req("/v1/admin/rewards", { method: "POST", body: { name: "x", cost: 1, stock: 1, valid_days: 1 } }));
    expect(state.fake.calls).toHaveLength(0);
  });
});

describe("B1 센서 상태", () => {
  it("운영 센서를 번호순으로, 신선도·오늘 수집 수·동기화 상태와 함께", async () => {
    // 오늘(한국 날짜) 수집만 센다
    const { kstDate } = await import("@/lib/time");
    state.fake.tables.collections!.push({ id: "c-today", user_id: T1, sensor_id: "S2", kst_day: kstDate() });
    const res = await sensors.GET(req("/v1/admin/sensors", { headers: ADMIN }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.sync).toEqual({
      last_success_at: "2026-12-01T00:00:00Z",
      last_error: null,
      dropped: { stale: 1, duplicate: 2, zero: 0, out_of_range: 0 },
    });
    expect(body.sensors.map((s: { id: string }) => s.id)).toEqual(["S2", "S3", "S10"]);
    expect(body.sensors[0]).toMatchObject({ temperature_c: 3.1, source: "APP", state: "FRESH", collections_today: 1 });
    expect(body.sensors[1]).toEqual({ id: "S3", name: "공대", temperature_c: null, measured_at: null, source: null, state: "NO_DATA", collections_today: 0 });
    expect(body.sensors[2]).toMatchObject({ temperature_c: -1.5, state: "STALE" });
  });
});

describe("B2 사용자 목록", () => {
  it("기본은 테스트 계정 제외, 수집 수·잔액을 합쳐서", async () => {
    const res = await users.GET(req("/v1/admin/users", { headers: ADMIN }));
    const body = await res.json();
    expect(body.users).toEqual([
      { user_id: U1, student_id: "2021040030", collections: 1, balance: 50, is_test: false, created_at: "2026-11-01T00:00:00Z" },
      { user_id: U2, student_id: null, collections: 0, balance: 0, is_test: false, created_at: "2026-11-02T00:00:00Z" },
    ]);
  });

  it("include_test=true면 테스트 계정도", async () => {
    const res = await users.GET(req("/v1/admin/users?include_test=true", { headers: ADMIN }));
    const body = await res.json();
    expect(body.users.map((u: { user_id: string }) => u.user_id)).toEqual([U1, U2, T1]);
    expect(body.users[2].balance).toBe(100);
  });

  it("include_test 값이 이상하면 400", async () => {
    const res = await users.GET(req("/v1/admin/users?include_test=yes", { headers: ADMIN }));
    expect(res.status).toBe(400);
  });
});

describe("B3 사용자 포인트 내역", () => {
  it("최신순, 종류별 설명", async () => {
    const res = await userPoints.GET(req(`/v1/admin/users/${U1}/points`, { headers: ADMIN }), params({ id: U1 }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.user_id).toBe(U1);
    expect(body.student_id).toBe("2021040030");
    expect(body.balance).toBe(50);
    expect(body.history).toEqual([
      { id: 3, amount: -100, reason: "REDEEM", description: "학생식당 아침밥 교환", ref_id: CP1, created_at: "2026-12-01T03:00:00Z" },
      { id: 2, amount: 50, reason: "FEEDBACK", description: "체감 피드백", ref_id: "fb-1", created_at: "2026-12-01T02:00:00Z" },
      { id: 1, amount: 100, reason: "COLLECT", description: "사회과학대 입구 센서 수집", ref_id: C1, created_at: "2026-12-01T01:00:00Z" },
    ]);
  });

  it("학번이 없으면 student_id null", async () => {
    const res = await userPoints.GET(req(`/v1/admin/users/${U2}/points`, { headers: ADMIN }), params({ id: U2 }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ user_id: U2, student_id: null, balance: 0, history: [] });
  });

  it("없는 사용자면 404 NOT_FOUND", async () => {
    const id = "44444444-4444-4444-8444-444444444444";
    const res = await userPoints.GET(req(`/v1/admin/users/${id}/points`, { headers: ADMIN }), params({ id }));
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("NOT_FOUND");
  });

  it("uuid가 아니면 400", async () => {
    const res = await userPoints.GET(req("/v1/admin/users/x/points", { headers: ADMIN }), params({ id: "x" }));
    expect(res.status).toBe(400);
  });
});

describe("B4~B6 쿠폰 품목", () => {
  it("B4 판매 중지 포함 전체와 발급 수", async () => {
    const body = await (await rewards.GET(req("/v1/admin/rewards", { headers: ADMIN }))).json();
    expect(body.rewards).toEqual([
      { id: 1, name: "학생식당 아침밥", cost: 100, stock: 5, valid_days: 7, active: true, issued_count: 1 },
      { id: 2, name: "커피", cost: 500, stock: 0, valid_days: 3, active: false, issued_count: 0 },
    ]);
  });

  it("B5 추가 → 201, active 기본 true", async () => {
    const res = await rewards.POST(
      req("/v1/admin/rewards", { method: "POST", headers: ADMIN, body: { name: "우산 대여", cost: 300, stock: 10, valid_days: 1 } }),
    );
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: 3, name: "우산 대여", cost: 300, stock: 10, valid_days: 1, active: true, issued_count: 0 });
  });

  it("B5 cost 0이면 400", async () => {
    const res = await rewards.POST(req("/v1/admin/rewards", { method: "POST", headers: ADMIN, body: { name: "x", cost: 0, stock: 1, valid_days: 1 } }));
    expect(res.status).toBe(400);
  });

  it("B6 보낸 항목만 바꾼다", async () => {
    const res = await rewardOne.PATCH(
      req("/v1/admin/rewards/1", { method: "PATCH", headers: ADMIN, body: { stock: 0, active: false } }),
      params({ id: "1" }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: 1, name: "학생식당 아침밥", cost: 100, stock: 0, valid_days: 7, active: false, issued_count: 1 });
    const patchCall = state.fake.calls.find((c) => c.op === "update");
    expect(patchCall?.payload).toEqual({ stock: 0, active: false });
  });

  it("B6 없는 품목 404, 음수 재고·0 포인트·빈 본문 400", async () => {
    const patch = (id: string, body: unknown) =>
      rewardOne.PATCH(req(`/v1/admin/rewards/${id}`, { method: "PATCH", headers: ADMIN, body }), params({ id }));
    expect((await patch("99", { stock: 1 })).status).toBe(404);
    expect((await patch("1", { stock: -1 })).status).toBe(400);
    expect((await patch("1", { cost: 0 })).status).toBe(400);
    expect((await patch("1", {})).status).toBe(400);
  });
});

describe("B8·B9 판단 기준", () => {
  it("B8 전체 기준", async () => {
    const body = await (await rules.GET(req("/v1/admin/request-rules", { headers: ADMIN }))).json();
    expect(body.rules[0]).toEqual({
      request_type: "COLD_SENSITIVE",
      enabled: true,
      delta_c: -0.5,
      weekly_limit: 2,
      auto_apply: true,
      guide_text: "추위",
      updated_by: null,
      updated_at: "2026-12-01T00:00:00Z",
    });
  });

  const patch = (type: string, body: unknown) =>
    ruleOne.PATCH(req(`/v1/admin/request-rules/${type}`, { method: "PATCH", headers: ADMIN, body }), params({ type }));

  it("B9 보낸 항목만 바꾸고 updated_by에 관리자 이메일", async () => {
    const res = await patch("COLD_SENSITIVE", { delta_c: -1, auto_apply: false });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ request_type: "COLD_SENSITIVE", enabled: true, delta_c: -1, weekly_limit: 2, auto_apply: false, guide_text: "추위", updated_by: "admin@example.com" });
    expect(Date.now() - Date.parse(body.updated_at)).toBeLessThan(5000);
    const upd = state.fake.calls.find((c) => c.op === "update")!;
    expect(Object.keys(upd.payload as object).sort()).toEqual(["auto_apply", "delta_c", "updated_at", "updated_by"]);
  });

  it("B9 delta_c 0.3(0.5 단위 아님) → 400, 범위 밖 1.5 → 400, 음수 weekly_limit → 400", async () => {
    expect((await patch("COLD_SENSITIVE", { delta_c: 0.3 })).status).toBe(400);
    expect((await patch("COLD_SENSITIVE", { delta_c: 1.5 })).status).toBe(400);
    expect((await patch("COLD_SENSITIVE", { weekly_limit: -1 })).status).toBe(400);
  });

  it("B9 없는 종류 → 404", async () => {
    const res = await patch("WINDY", { enabled: false });
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("NOT_FOUND");
  });
});

describe("B10·B11 맞춤 요청 검토", () => {
  it("B10 PENDING만, 오래된 것부터", async () => {
    const body = await (await requests.GET(req("/v1/admin/requests?status=PENDING", { headers: ADMIN }))).json();
    expect(body.items).toEqual([
      { id: 5, user_id: U1, request_type: "COLD_SENSITIVE", message: "추워요", status: "PENDING", created_at: "2026-12-01T04:00:00Z" },
      { id: 7, user_id: U2, request_type: "HOT_SENSITIVE", message: null, status: "PENDING", created_at: "2026-12-01T05:00:00Z" },
    ]);
  });

  it("B10 status가 없거나 PENDING이 아니면 400", async () => {
    expect((await requests.GET(req("/v1/admin/requests", { headers: ADMIN }))).status).toBe(400);
    expect((await requests.GET(req("/v1/admin/requests?status=APPROVED", { headers: ADMIN }))).status).toBe(400);
  });

  const post = (id: string, body: unknown) =>
    review.POST(req(`/v1/admin/requests/${id}/review`, { method: "POST", headers: ADMIN, body }), params({ id }));

  it("B11 DB 함수에 p_id·p_decision·p_admin을 넘기고 결과를 그대로", async () => {
    const seen: unknown[] = [];
    state.fake.rpc = (name, args) => {
      seen.push([name, args]);
      return { data: { status: 200, body: { id: 5, status: "APPROVED", request_offset_c: -0.5, reviewed_by: "admin@example.com" } }, error: null };
    };
    const res = await post("5", { decision: "APPROVE" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: 5, status: "APPROVED", request_offset_c: -0.5, reviewed_by: "admin@example.com" });
    expect(seen).toEqual([["fn_review_request", { p_id: 5, p_decision: "APPROVE", p_admin: "admin@example.com" }]]);
  });

  it("B11 이미 처리된 요청 409는 그대로 통과", async () => {
    const conflict = { error: { code: "REQUEST_ALREADY_REVIEWED", message: "이미 처리된 요청입니다" } };
    state.fake.rpc = () => ({ data: { status: 409, body: conflict }, error: null });
    const res = await post("6", { decision: "REJECT" });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual(conflict);
  });

  it("B11 decision이 이상하면 DB 함수를 부르지 않고 400", async () => {
    let called = false;
    state.fake.rpc = () => {
      called = true;
      return { data: null, error: null };
    };
    expect((await post("5", { decision: "MAYBE" })).status).toBe(400);
    expect((await post("abc", { decision: "APPROVE" })).status).toBe(400);
    expect(called).toBe(false);
  });
});

describe("B12·B13 운영자 지급 (#47)", () => {
  const grantPoints = (id: string, body: unknown, headers: Record<string, string> = ADMIN) =>
    userPoints.POST(req(`/v1/admin/users/${id}/points`, { method: "POST", headers, body }), params({ id }));
  const grantCoupon = (id: string, body: unknown, headers: Record<string, string> = ADMIN) =>
    userCoupons.POST(req(`/v1/admin/users/${id}/coupons`, { method: "POST", headers, body }), params({ id }));

  function recordRpc(result: { status: number; body: unknown }) {
    const seen: unknown[] = [];
    state.fake.rpc = (name, args) => {
      seen.push([name, args]);
      return { data: result, error: null };
    };
    return seen;
  }

  it("B12 DB 함수에 사용자·금액·앞뒤 공백 뺀 사유·관리자 이메일을 넘기고 201을 그대로", async () => {
    const body = { grant_id: 1, user_id: U1, amount: 1000, balance: 1050 };
    const seen = recordRpc({ status: 201, body });
    const res = await grantPoints(U1, { amount: 1000, note: "  시연 보상  " });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual(body);
    expect(seen).toEqual([
      ["fn_admin_grant_points", { p_user_id: U1, p_amount: 1000, p_note: "시연 보상", p_admin: "admin@example.com" }],
    ]);
  });

  it("B12 금액 0·10001·소수, 사유 없음·101자면 DB 함수를 부르지 않고 400", async () => {
    const seen = recordRpc({ status: 201, body: {} });
    for (const body of [
      { amount: 0, note: "x" },
      { amount: 10001, note: "x" },
      { amount: 1.5, note: "x" },
      { amount: 100 },
      { amount: 100, note: "   " },
      { amount: 100, note: "가".repeat(101) },
    ]) {
      const res = await grantPoints(U1, body);
      expect(res.status).toBe(400);
      expect((await res.json()).error.code).toBe("INVALID_FIELD");
    }
    expect((await grantPoints("x", { amount: 100, note: "x" })).status).toBe(400);
    expect(seen).toHaveLength(0);
  });

  it("B12 없는 사용자 404는 그대로", async () => {
    const notFound = { error: { code: "NOT_FOUND", message: "없는 사용자입니다" } };
    recordRpc({ status: 404, body: notFound });
    const id = "44444444-4444-4444-8444-444444444444";
    const res = await grantPoints(id, { amount: 100, note: "x" });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual(notFound);
  });

  it("B12·B13 관리자가 아니면 DB 함수를 부르지 않는다", async () => {
    const seen = recordRpc({ status: 201, body: {} });
    expect((await grantPoints(U1, { amount: 100, note: "x" }, {})).status).toBe(401);
    expect((await grantCoupon(U1, { reward_id: 1, note: "x" }, { authorization: "Bearer usermeta-jwt" })).status).toBe(403);
    expect(seen).toHaveLength(0);
  });

  it("B13 DB 함수에 품목·사유·관리자 이메일을 넘기고 201을 그대로", async () => {
    const body = { grant_id: 2, user_id: U1, coupon_id: CP1, code: "7KQ2M9XA", reward_name: "학생식당 아침밥", expires_at: "2026-12-13T14:59:59Z" };
    const seen = recordRpc({ status: 201, body });
    const res = await grantCoupon(U1, { reward_id: 1, note: "시연 쿠폰" });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual(body);
    expect(seen).toEqual([
      ["fn_admin_grant_coupon", { p_user_id: U1, p_reward_id: 1, p_note: "시연 쿠폰", p_admin: "admin@example.com" }],
    ]);
  });

  it("B13 재고 없음 409는 그대로, reward_id가 없거나 0이면 400", async () => {
    const out = { error: { code: "OUT_OF_STOCK", message: "지금은 교환할 수 없는 품목이에요" } };
    recordRpc({ status: 409, body: out });
    const res = await grantCoupon(U1, { reward_id: 2, note: "x" });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual(out);
    expect((await grantCoupon(U1, { note: "x" })).status).toBe(400);
    expect((await grantCoupon(U1, { reward_id: 0, note: "x" })).status).toBe(400);
  });

  it("B3 내역에서 ADMIN은 '운영자 지급 · 사유'로 설명한다", async () => {
    state.fake.tables.point_ledger!.push({ id: 5, user_id: U1, amount: 1000, reason: "ADMIN", ref_id: "7", created_at: "2026-12-01T04:00:00Z" });
    state.fake.tables.admin_grants = [{ id: 7, user_id: U1, kind: "POINTS", amount: 1000, note: "시연 보상" }];
    const body = await (await userPoints.GET(req(`/v1/admin/users/${U1}/points`, { headers: ADMIN }), params({ id: U1 }))).json();
    expect(body.balance).toBe(1050);
    expect(body.history[0]).toEqual({ id: 5, amount: 1000, reason: "ADMIN", description: "운영자 지급 · 시연 보상", ref_id: "7", created_at: "2026-12-01T04:00:00Z" });
  });
});
