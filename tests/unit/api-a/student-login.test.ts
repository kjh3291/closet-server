// A17 POST /v1/auth/student-login — 메모리 DB(api-c fake-db)로 실제 쿼리 모양까지 확인한다. 네트워크 없음.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashToken } from "@/lib/auth";
import { createFakeDb, req, type FakeDb } from "../api-c/fake-db";

const state: { fake: FakeDb } = vi.hoisted(() => ({ fake: null as unknown as FakeDb }));
vi.mock("@/lib/db", () => ({ db: () => state.fake.client, callFn: vi.fn() }));

const A17 = await import("@/app/v1/auth/student-login/route");

const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";

const login = (body: unknown) => A17.POST(req("/v1/auth/student-login", { method: "POST", body }));
const usersRow = (id: string) => state.fake.tables.users!.find((u) => u.id === id)!;

let logs: unknown[][] = [];

beforeEach(() => {
  state.fake = createFakeDb({
    users: [
      { id: U1, token_hash: "old-hash-1", student_id: "2021040030" },
      { id: U2, token_hash: "old-hash-2", student_id: null },
    ],
  });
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

/** 로그 어디에도 토큰 원문(ck_…)이 없어야 한다 */
function expectNoTokenInLogs(token?: string) {
  const text = logs.map((a) => a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ")).join("\n");
  expect(text).not.toContain("ck_");
  if (token) expect(text).not.toContain(token);
}

describe("A17 POST /v1/auth/student-login", () => {
  it("200 {user_id, token}, 저장된 해시 = hashToken(돌려준 토큰), 다른 사용자는 그대로", async () => {
    const res = await login({ student_id: " 2021040030 " });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Object.keys(body)).toEqual(["user_id", "token"]);
    expect(body.user_id).toBe(U1);
    expect(body.token).toMatch(/^ck_[A-Za-z0-9_-]{43}$/);
    expect(usersRow(U1).token_hash).toBe(hashToken(body.token));
    expect(usersRow(U2).token_hash).toBe("old-hash-2");
    // 문장 하나: users update … where student_id = … returning id
    expect(state.fake.calls).toEqual([
      { table: "users", op: "update", filters: ["student_id=eq.2021040030"], payload: { token_hash: hashToken(body.token) }, options: {} },
    ]);
    expectNoTokenInLogs(body.token);
  });

  it("다시 로그인하면 토큰이 또 바뀐다(예전 토큰은 더 이상 맞지 않음)", async () => {
    const first = (await (await login({ student_id: "2021040030" })).json()).token;
    const second = (await (await login({ student_id: "2021040030" })).json()).token;
    expect(second).not.toBe(first);
    expect(usersRow(U1).token_hash).toBe(hashToken(second));
    expect(usersRow(U1).token_hash).not.toBe(hashToken(first));
  });

  it("등록되지 않은 학번이면 404 NOT_FOUND, 아무 행도 바뀌지 않는다", async () => {
    const res = await login({ student_id: "2099999999" });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { code: "NOT_FOUND", message: "등록된 학번이 없어요" } });
    expect(usersRow(U1).token_hash).toBe("old-hash-1");
    expectNoTokenInLogs();
  });

  it.each([
    [{ student_id: "202104003" }], // 9자리
    [{ student_id: "20210400301" }], // 11자리
    [{ student_id: "2021O40030" }], // 글자
    [{ student_id: "" }],
    [{ student_id: null }],
    [{ student_id: 2021040030 }], // 숫자 타입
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

  it("DB 오류면 500, 토큰은 응답·로그 어디에도 없다", async () => {
    state.fake.failOn = { table: "users", op: "update" };
    const res = await login({ student_id: "2021040030" });
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("ck_");
    expect(logs.length).toBeGreaterThan(0); // 오류는 로그에 남긴다
    expectNoTokenInLogs();
  });
});
