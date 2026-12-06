// A17 POST /v1/auth/student-login (학번 + PIN) — 메모리 DB(api-c fake-db)로 실제 쿼리 모양까지 확인한다. 네트워크 없음.

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { hashPin, hashToken } from "@/lib/auth";
import { createFakeDb, req, type FakeDb } from "../api-c/fake-db";

const state: { fake: FakeDb } = vi.hoisted(() => ({ fake: null as unknown as FakeDb }));
vi.mock("@/lib/db", () => ({ db: () => state.fake.client, callFn: vi.fn() }));

const A17 = await import("@/app/v1/auth/student-login/route");

const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";
const SID = "2021040030";
const PIN = "0420";
const WRONG = { error: { code: "UNAUTHORIZED", message: "학번 또는 PIN이 맞지 않아요" } };

let PIN_HASH = "";
beforeAll(async () => {
  PIN_HASH = await hashPin(PIN);
});

const login = (body: unknown) => A17.POST(req("/v1/auth/student-login", { method: "POST", body }));
const row = (id: string) => state.fake.tables.users!.find((u) => u.id === id)!;

let logs: unknown[][] = [];
let rpcCalls: string[] = [];

beforeEach(() => {
  state.fake = createFakeDb({
    users: [
      { id: U1, token_hash: "old-hash-1", student_id: SID, student_pin_hash: PIN_HASH, pin_failed_count: 0, pin_locked_until: null },
      { id: U2, token_hash: "old-hash-2", student_id: null, student_pin_hash: null, pin_failed_count: 0, pin_locked_until: null },
    ],
  });
  // fn_pin_login_attempt와 같은 규칙: 잠기지 않았으면 1 늘리고(5번째면 10분 잠그고 0으로) OK, 잠겼으면 LOCKED, 없으면 NONE.
  // 가짜 DB는 한 번에 하나씩 처리하므로 실제 DB의 행 잠금처럼 예약이 겹치지 않는다
  state.fake.rpc = (name, args) => {
    rpcCalls.push(name);
    if (name !== "fn_pin_login_attempt") return { data: null, error: { message: "rpc 없음" } };
    const r = state.fake.tables.users!.find((u) => u.student_id === args.p_student_id);
    if (!r) return { data: { status: "NONE" }, error: null };
    if (r.pin_locked_until !== null && Date.parse(String(r.pin_locked_until)) > Date.now()) {
      return { data: { status: "LOCKED" }, error: null };
    }
    const n = Number(r.pin_failed_count) + 1;
    if (n >= 5) {
      r.pin_failed_count = 0;
      r.pin_locked_until = new Date(Date.now() + 10 * 60_000).toISOString();
    } else {
      r.pin_failed_count = n;
    }
    return { data: { status: "OK", user_id: r.id, pin_hash: r.student_pin_hash }, error: null };
  };
  rpcCalls = [];
  logs = [];
  for (const m of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, m).mockImplementation((...args: unknown[]) => {
      logs.push(args);
    });
  }
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** 로그 어디에도 토큰 원문(ck_…)·PIN·PIN 해시가 없어야 한다 */
function expectNothingSecretInLogs(...secrets: string[]) {
  const text = logs.map((a) => a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ")).join("\n");
  expect(text).not.toContain("ck_");
  expect(text).not.toContain("scrypt$");
  for (const s of [PIN, PIN_HASH, ...secrets]) expect(text).not.toContain(s);
}

describe("A17 POST /v1/auth/student-login", () => {
  it("200 {user_id, token}, 저장된 해시 = hashToken(돌려준 토큰), 다른 사용자는 그대로", async () => {
    const res = await login({ student_id: ` ${SID} `, pin: PIN });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Object.keys(body)).toEqual(["user_id", "token"]);
    expect(body.user_id).toBe(U1);
    expect(body.token).toMatch(/^ck_[A-Za-z0-9_-]{43}$/);
    expect(row(U1).token_hash).toBe(hashToken(body.token));
    expect(row(U2).token_hash).toBe("old-hash-2");
    // 예약 1번(DB 함수) + 바꾸기 1번 (update … where id and student_id … returning id)
    expect(rpcCalls).toEqual(["fn_pin_login_attempt"]);
    expect(state.fake.calls.map((c) => [c.op, c.filters])).toEqual([["update", [`id=eq.${U1}`, `student_id=eq.${SID}`]]]);
    expect(state.fake.calls[0]!.payload).toEqual({ token_hash: hashToken(body.token), pin_failed_count: 0, pin_locked_until: null });
    expectNothingSecretInLogs(body.token);
  });

  it("다시 로그인하면 토큰이 또 바뀐다(예전 토큰은 더 이상 맞지 않음)", async () => {
    const first = (await (await login({ student_id: SID, pin: PIN })).json()).token;
    const second = (await (await login({ student_id: SID, pin: PIN })).json()).token;
    expect(second).not.toBe(first);
    expect(row(U1).token_hash).toBe(hashToken(second));
  });

  it("틀린 PIN과 없는 학번은 같은 401·같은 본문, 토큰은 그대로", async () => {
    const wrongPin = await login({ student_id: SID, pin: "0000" });
    const unknown = await login({ student_id: "2099999999", pin: PIN });
    expect(wrongPin.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(await wrongPin.json()).toEqual(WRONG);
    expect(await unknown.json()).toEqual(WRONG);
    expect(row(U1).token_hash).toBe("old-hash-1");
    expect(row(U1).pin_failed_count).toBe(1);
    expectNothingSecretInLogs();
  });

  it("5번째 실패에서 잠기고, 잠긴 동안은 맞는 PIN이어도 429 LOGIN_LOCKED", async () => {
    for (let i = 1; i <= 4; i++) {
      expect((await login({ student_id: SID, pin: "0000" })).status).toBe(401);
      expect(row(U1).pin_failed_count).toBe(i);
    }
    expect((await login({ student_id: SID, pin: "0000" })).status).toBe(401);
    expect(row(U1).pin_locked_until).not.toBeNull();

    const res = await login({ student_id: SID, pin: PIN });
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({
      error: { code: "LOGIN_LOCKED", message: "PIN을 여러 번 틀려서 10분 동안 로그인할 수 없어요" },
    });
    expect(row(U1).token_hash).toBe("old-hash-1");
    expectNothingSecretInLogs();
  });

  it("동시에 8개를 보내도 PIN 비교는 5번뿐: 401 5개, 429 3개", async () => {
    const results = await Promise.all(Array.from({ length: 8 }, () => login({ student_id: SID, pin: "0000" })));
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429, 429, 429]);
    expect(row(U1).pin_locked_until).not.toBeNull();
    expect(row(U1).token_hash).toBe("old-hash-1");
  });

  it("4번 틀린 뒤 5번째에 맞는 PIN이면 200 (5번째 예약이 건 잠금은 성공이 지운다)", async () => {
    for (let i = 0; i < 4; i++) await login({ student_id: SID, pin: "0000" });
    const res = await login({ student_id: SID, pin: PIN });
    expect(res.status).toBe(200);
    expect(row(U1).pin_failed_count).toBe(0);
    expect(row(U1).pin_locked_until).toBeNull();
  });

  it("잠금 시각이 지나면 다시 로그인할 수 있고, 성공하면 실패 횟수·잠금을 지운다", async () => {
    Object.assign(row(U1), { pin_failed_count: 3, pin_locked_until: new Date(Date.now() - 1000).toISOString() });
    const res = await login({ student_id: SID, pin: PIN });
    expect(res.status).toBe(200);
    expect(row(U1).pin_failed_count).toBe(0);
    expect(row(U1).pin_locked_until).toBeNull();
  });

  it("성공하면 실패 횟수가 0으로 돌아가 다시 5번을 틀려야 잠긴다", async () => {
    for (let i = 0; i < 4; i++) await login({ student_id: SID, pin: "0000" });
    expect(row(U1).pin_failed_count).toBe(4);
    expect((await login({ student_id: SID, pin: PIN })).status).toBe(200);
    expect(row(U1).pin_failed_count).toBe(0);
    expect((await login({ student_id: SID, pin: "0000" })).status).toBe(401);
    expect(row(U1).pin_locked_until).toBeNull();
  });

  it.each([
    [{ student_id: SID }], // pin 없음
    [{ pin: PIN }], // 학번 없음
    [{ student_id: SID, pin: null }],
    [{ student_id: null, pin: PIN }],
    [{ student_id: SID, pin: "123" }],
    [{ student_id: SID, pin: "12345" }],
    [{ student_id: SID, pin: "12a4" }],
    [{ student_id: SID, pin: 1234 }],
    [{ student_id: "202104003", pin: PIN }], // 9자리
    [{ student_id: "20210400301", pin: PIN }], // 11자리
    [{ student_id: "2021O40030", pin: PIN }],
    [{ student_id: 2021040030, pin: PIN }],
    [{}],
  ])("형식이 틀리면 400 INVALID_FIELD, DB를 부르지 않는다: %j", async (body) => {
    const res = await login(body);
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("INVALID_FIELD");
    expect(state.fake.calls).toEqual([]);
  });

  it("JSON이 아니면 400", async () => {
    const res = await A17.POST(
      new Request("http://localhost/v1/auth/student-login", { method: "POST", body: "{bad", headers: { "content-type": "application/json" } }),
    );
    expect(res.status).toBe(400);
  });

  it("예약 DB 함수가 실패하면 500, PIN 비교·토큰 교체를 하지 않는다", async () => {
    state.fake.rpc = () => ({ data: null, error: { code: "XX000", message: "boom", details: `row (${PIN_HASH})` } });
    const res = await login({ student_id: SID, pin: PIN });
    expect(res.status).toBe(500);
    expect(state.fake.calls).toEqual([]);
    expectNothingSecretInLogs();
  });

  it("DB 오류면 500, 토큰·PIN·해시는 응답·로그 어디에도 없다", async () => {
    state.fake.failOn = { table: "users", op: "update" };
    const res = await login({ student_id: SID, pin: PIN });
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("ck_");
    expect(logs.length).toBeGreaterThan(0); // 오류는 로그에 남긴다
    expectNothingSecretInLogs();
  });
});
