import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/errors";
import { hashToken, verifyPin } from "@/lib/auth";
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
const A16 = await import("@/app/v1/me/student-id/route");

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
  beforeEach(() => {
    // 자주 가는 곳: 기본은 고르지 않음
    vi.mocked(q.favoriteSensorIds).mockResolvedValue([]);
    vi.mocked(q.activeSensorIds).mockResolvedValue(new Set(["S4", "S7", "S9", "S21", "S901"]));
  });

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
        student_id: null,
        bmi_band: "THIN",
        styles: ["MINIMAL", "CASUAL"],
        bmi_offset_c: -1,
        feedback_offset_c: -0.5,
        request_offset_c: 0,
        balance: 1350,
        today_collect_points: 200,
        daily_cap: 500,
        today_feedback_done: true,
        favorite_sensor_ids: [],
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

  it("등록한 학번이 있으면 student_id로 돌려준다(user_id 다음)", async () => {
    vi.mocked(auth.requireUser).mockResolvedValue(user({ student_id: "2021040030" }));
    vi.mocked(q.ledgerSums).mockResolvedValue({ balance: 0, todayCollect: 0 });
    vi.mocked(q.dailyCap).mockResolvedValue(300);
    vi.mocked(q.feedbackDoneOn).mockResolvedValue(false);
    const body = await (await A3.GET(req("/v1/me"))).json();
    expect(body.student_id).toBe("2021040030");
    expect(Object.keys(body).slice(0, 2)).toEqual(["user_id", "student_id"]);
  });

  it("401", async () => {
    vi.mocked(auth.requireUser).mockRejectedValue(new ApiError("UNAUTHORIZED"));
    expect((await A3.GET(req("/v1/me"))).status).toBe(401);
  });

  function mockSums() {
    vi.mocked(q.ledgerSums).mockResolvedValue({ balance: 0, todayCollect: 0 });
    vi.mocked(q.dailyCap).mockResolvedValue(300);
    vi.mocked(q.feedbackDoneOn).mockResolvedValue(false);
  }

  it("favorite_sensor_ids: 저장 순서 그대로, 활성 센서만, 시험 센서(S901)는 빼고 S9(9번)는 둔다, 맨 끝 키", async () => {
    mockSums();
    vi.mocked(q.favoriteSensorIds).mockResolvedValue(["S21", "S4", "S5", "S901", "S9"]); // S5는 비활성
    const body = await (await A3.GET(req("/v1/me"))).json();
    expect(body.favorite_sensor_ids).toEqual(["S21", "S4", "S9"]);
    expect(Object.keys(body).at(-1)).toBe("favorite_sensor_ids");
    expect(q.favoriteSensorIds).toHaveBeenCalledWith(USER_ID);
  });

  it("정상: 고르지 않았으면 favorite_sensor_ids는 빈 배열로 있다 (필드 없음과 구별)", async () => {
    mockSums();
    const body = await (await A3.GET(req("/v1/me"))).json();
    expect(body).toHaveProperty("favorite_sensor_ids");
    expect(body.favorite_sensor_ids).toEqual([]);
  });

  it.each([
    ["저장값", () => vi.mocked(q.favoriteSensorIds).mockRejectedValue(new ApiError("INTERNAL"))],
    ["활성 센서", () => vi.mocked(q.activeSensorIds).mockRejectedValue(new ApiError("INTERNAL"))],
  ])("자주 가는 곳 읽기(%s)가 실패해도 200, favorite_sensor_ids 필드는 뺀다 (앱: 기능 전 서버로 보고 3/3·A18 안 함)", async (_name, breakIt) => {
    mockSums();
    breakIt();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = await A3.GET(req("/v1/me"));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body).not.toHaveProperty("favorite_sensor_ids");
      expect(Object.keys(body).at(-1)).toBe("today_feedback_done");
      expect(body.daily_cap).toBe(300);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("A16 PUT /v1/me/student-id", () => {
  const put = (body: unknown) => A16.PUT(req("/v1/me/student-id", { method: "PUT", body }));
  const PIN_HASH = expect.stringMatching(/^scrypt\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{43}$/);

  it("200 학번·PIN 저장 (학번 앞뒤 공백은 뺀다, PIN은 해시로만 넘긴다, 응답에 PIN 없음)", async () => {
    const res = await put({ student_id: " 2021040030 ", pin: "0420" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ student_id: "2021040030" });
    expect(q.updateStudentId).toHaveBeenCalledWith(USER_ID, "2021040030", PIN_HASH);
    const pinHash = vi.mocked(q.updateStudentId).mock.calls[0]![2]!;
    expect(await verifyPin("0420", pinHash)).toBe(true);
    expect(await verifyPin("0421", pinHash)).toBe(false);
  });

  it("200 null이면 학번·PIN 모두 해제 (pin을 같이 보내도 무시)", async () => {
    for (const body of [{ student_id: null }, { student_id: null, pin: "1234" }]) {
      vi.mocked(q.updateStudentId).mockClear();
      const res = await put(body);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ student_id: null });
      expect(q.updateStudentId).toHaveBeenCalledWith(USER_ID, null, null);
    }
  });

  it("같은 계정이 같은 학번을 다시 보내도 200 (PIN 변경)", async () => {
    vi.mocked(auth.requireUser).mockResolvedValue(user({ student_id: "2021040030" }));
    const res = await put({ student_id: "2021040030", pin: "9999" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ student_id: "2021040030" });
  });

  it.each([
    [{ student_id: "2021040030" }], // 학번만 있고 pin 없음
    [{ student_id: "2021040030", pin: null }],
    [{ student_id: "2021040030", pin: "123" }], // 3자리
    [{ student_id: "2021040030", pin: "12345" }], // 5자리
    [{ student_id: "2021040030", pin: "12a4" }],
    [{ student_id: "2021040030", pin: " 1234" }], // PIN은 공백을 빼지 않는다
    [{ student_id: "2021040030", pin: 1234 }], // 숫자 타입
    [{ student_id: "202104003", pin: "1234" }], // 9자리
    [{ student_id: "20210400301", pin: "1234" }], // 11자리
    [{ student_id: "2021O40030", pin: "1234" }], // 글자
    [{ student_id: "2021-04003", pin: "1234" }],
    [{ student_id: "", pin: "1234" }],
    [{ student_id: 2021040030, pin: "1234" }], // 숫자 타입
    [{ pin: "1234" }], // 학번 필드 없음
    [{}],
  ])("형식이 틀리면 400 INVALID_FIELD: %j", async (body) => {
    const res = await put(body);
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("INVALID_FIELD");
    expect(q.updateStudentId).not.toHaveBeenCalled();
  });

  it("JSON이 아니면 400", async () => {
    const res = await A16.PUT(req("/v1/me/student-id", { method: "PUT", raw: "{bad" }));
    expect(res.status).toBe(400);
  });

  it("토큰이 틀리면 본문 검사보다 먼저 401", async () => {
    vi.mocked(auth.requireUser).mockRejectedValue(new ApiError("UNAUTHORIZED"));
    const res = await A16.PUT(req("/v1/me/student-id", { method: "PUT", raw: "{bad" }));
    expect(res.status).toBe(401);
    expect(q.updateStudentId).not.toHaveBeenCalled();
  });

  it("다른 계정이 이미 쓰는 학번이면 409 STUDENT_ID_TAKEN", async () => {
    vi.mocked(q.updateStudentId).mockRejectedValue(new ApiError("STUDENT_ID_TAKEN"));
    const res = await put({ student_id: "2021040030", pin: "1234" });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: { code: "STUDENT_ID_TAKEN", message: "이미 다른 계정에 등록된 학번이에요" },
    });
  });
});

describe("queries.updateStudentId (가짜 supabase)", () => {
  async function run(error: unknown, studentId: string | null = "2021040030", pinHash: string | null = "scrypt$s$h") {
    const { updateStudentId } = await vi.importActual<typeof import("@/lib/user/queries")>("@/lib/user/queries");
    const calls: unknown[] = [];
    const fake = {
      from: (table: string) => ({
        update: (patch: unknown) => ({
          eq: (col: string, v: unknown) => {
            calls.push({ table, patch, col, v });
            return Promise.resolve({ data: null, error });
          },
        }),
      }),
    } as unknown as NonNullable<Parameters<typeof updateStudentId>[3]>;
    return { calls, result: updateStudentId(USER_ID, studentId, pinHash, fake) };
  }

  it("자기 행의 학번·PIN 해시를 쓰고 실패 횟수·잠금을 초기화한다", async () => {
    const { calls, result } = await run(null);
    await expect(result).resolves.toBeUndefined();
    expect(calls).toEqual([
      {
        table: "users",
        patch: { student_id: "2021040030", student_pin_hash: "scrypt$s$h", pin_failed_count: 0, pin_locked_until: null },
        col: "id",
        v: USER_ID,
      },
    ]);
  });

  it("학번 null이면 PIN 해시도 null", async () => {
    const { calls, result } = await run(null, null, "scrypt$s$h");
    await result;
    expect(calls).toEqual([
      { table: "users", patch: { student_id: null, student_pin_hash: null, pin_failed_count: 0, pin_locked_until: null }, col: "id", v: USER_ID },
    ]);
  });

  it("unique 위반(23505)이면 409 STUDENT_ID_TAKEN", async () => {
    const { result } = await run({ code: "23505", message: "duplicate key value violates unique constraint \"users_student_id_key\"" });
    await expect(result).rejects.toMatchObject({ status: 409, code: "STUDENT_ID_TAKEN" });
  });

  it("그 밖의 DB 오류는 500, 로그에는 code·message만 (details의 행 값·해시는 남기지 않는다)", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { result } = await run({ code: "23514", message: "violates check", details: "Failing row contains (scrypt$s$h)" });
      await expect(result).rejects.toMatchObject({ status: 500, code: "INTERNAL" });
      expect(JSON.stringify(spy.mock.calls)).not.toContain("scrypt$");
    } finally {
      spy.mockRestore();
    }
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
