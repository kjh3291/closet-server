import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/errors";
import { USER_ID, req, user } from "./helpers";

vi.mock("@/lib/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/auth")>()), requireUser: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: vi.fn(), callFn: vi.fn() }));
vi.mock("@/lib/user/queries");

const auth = await import("@/lib/auth");
const q = await import("@/lib/user/queries");
const A18 = await import("@/app/v1/me/places/route");

const put = (body: unknown) => A18.PUT(req("/v1/me/places", { method: "PUT", body }));
const ACTIVE = new Set(["S4", "S7", "S9", "S15", "S21"]);

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(auth.requireUser).mockResolvedValue(user());
  vi.mocked(q.activeSensorIdsAmong).mockImplementation(async (ids) => new Set(ids.filter((id) => ACTIVE.has(id))));
});

describe("A18 PUT /v1/me/places", () => {
  it("200 저장한 배열을 순서 그대로 돌려준다 (센서 확인은 in 조회 1번)", async () => {
    const res = await put({ favorite_sensor_ids: ["S15", "S4", "S7"] });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ favorite_sensor_ids: ["S15", "S4", "S7"] });
    expect(q.activeSensorIdsAmong).toHaveBeenCalledTimes(1);
    expect(q.activeSensorIdsAmong).toHaveBeenCalledWith(["S15", "S4", "S7"]);
    expect(q.updateFavoriteSensors).toHaveBeenCalledWith(USER_ID, ["S15", "S4", "S7"]);
  });

  it("200 빈 배열 = 해제", async () => {
    vi.mocked(q.activeSensorIdsAmong).mockResolvedValue(new Set());
    const res = await put({ favorite_sensor_ids: [] });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ favorite_sensor_ids: [] });
    expect(q.updateFavoriteSensors).toHaveBeenCalledWith(USER_ID, []);
  });

  it("S9(9번)는 실제 센서라 저장된다", async () => {
    const res = await put({ favorite_sensor_ids: ["S9"] });
    expect(res.status).toBe(200);
  });

  it("64개까지 받는다", async () => {
    const ids = Array.from({ length: 64 }, (_, i) => `S${i + 1}`);
    vi.mocked(q.activeSensorIdsAmong).mockResolvedValue(new Set(ids));
    expect((await put({ favorite_sensor_ids: ids })).status).toBe(200);
  });

  it.each([
    [{ favorite_sensor_ids: Array.from({ length: 65 }, (_, i) => `S${i + 1}`) }], // 64개 초과
    [{ favorite_sensor_ids: ["S4", "S7", "S4"] }], // 중복
    [{ favorite_sensor_ids: ["s4"] }],
    [{ favorite_sensor_ids: ["S"] }],
    [{ favorite_sensor_ids: ["S12345"] }], // 5자리
    [{ favorite_sensor_ids: [" S4"] }],
    [{ favorite_sensor_ids: ["4"] }],
    [{ favorite_sensor_ids: [4] }],
    [{ favorite_sensor_ids: [null] }],
    [{ favorite_sensor_ids: "S4" }],
    [{ favorite_sensor_ids: null }],
    [{}],
    // 형식 오류가 섞이면 없는 센서보다 400이 먼저
    [{ favorite_sensor_ids: ["S901", "bad"] }],
  ])("형식이 틀리면 400 INVALID_FIELD: %j", async (body) => {
    const res = await put(body);
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("INVALID_FIELD");
    expect(q.activeSensorIdsAmong).not.toHaveBeenCalled();
    expect(q.updateFavoriteSensors).not.toHaveBeenCalled();
  });

  it("JSON이 아니면 400", async () => {
    const res = await A18.PUT(req("/v1/me/places", { method: "PUT", raw: "{bad" }));
    expect(res.status).toBe(400);
  });

  it.each([
    [["S4", "S5"], "없거나 비활성"],
    [["S901"], "시험 센서"],
    [["S4", "S999"], "시험 센서 섞임"],
  ])("404 UNKNOWN_SENSOR: %j (%s), 저장하지 않는다", async (ids) => {
    const res = await put({ favorite_sensor_ids: ids });
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("UNKNOWN_SENSOR");
    expect(q.updateFavoriteSensors).not.toHaveBeenCalled();
  });

  it("토큰이 틀리면 본문 검사보다 먼저 401", async () => {
    vi.mocked(auth.requireUser).mockRejectedValue(new ApiError("UNAUTHORIZED"));
    const res = await A18.PUT(req("/v1/me/places", { method: "PUT", raw: "{bad" }));
    expect(res.status).toBe(401);
    expect(q.updateFavoriteSensors).not.toHaveBeenCalled();
  });

  it("저장이 실패하면 500", async () => {
    vi.mocked(q.updateFavoriteSensors).mockRejectedValue(new ApiError("INTERNAL"));
    const res = await put({ favorite_sensor_ids: ["S4"] });
    expect(res.status).toBe(500);
  });
});

describe("queries 개인화 조회 (가짜 supabase)", () => {
  const actual = () => vi.importActual<typeof import("@/lib/user/queries")>("@/lib/user/queries");

  it("favoriteSensorIds: users에서 그 사용자의 칸만, 행이 없으면 []", async () => {
    const { favoriteSensorIds } = await actual();
    const calls: unknown[] = [];
    const fake = (data: unknown) =>
      ({
        from: (table: string) => ({
          select: (cols: string) => ({
            eq: (col: string, v: unknown) => ({
              maybeSingle: () => {
                calls.push({ table, cols, col, v });
                return Promise.resolve({ data, error: null });
              },
            }),
          }),
        }),
      }) as unknown as NonNullable<Parameters<typeof favoriteSensorIds>[1]>;
    expect(await favoriteSensorIds(USER_ID, fake({ favorite_sensor_ids: ["S4", "S7"] }))).toEqual(["S4", "S7"]);
    expect(await favoriteSensorIds(USER_ID, fake(null))).toEqual([]);
    expect(calls[0]).toEqual({ table: "users", cols: "favorite_sensor_ids", col: "id", v: USER_ID });
  });

  it("personalVisits: fn_personal_visits(p_user)를 부르고 센서마다 한 줄의 slots를 (센서, 날, 시)로 푼다", async () => {
    const { personalVisits } = await actual();
    const calls: unknown[] = [];
    const fake = {
      rpc: (name: string, args: unknown) => {
        calls.push({ name, args });
        return Promise.resolve({
          data: [
            { sensor_id: "S4", slots: ["2026-12-10 09", "2026-12-09 20"] },
            { sensor_id: "S7", slots: ["2026-12-10 15"] },
          ],
          error: null,
        });
      },
    } as unknown as NonNullable<Parameters<typeof personalVisits>[1]>;
    expect(await personalVisits(USER_ID, fake)).toEqual([
      { sensor_id: "S4", kst_day: "2026-12-10", kst_hour: 9 },
      { sensor_id: "S4", kst_day: "2026-12-09", kst_hour: 20 },
      { sensor_id: "S7", kst_day: "2026-12-10", kst_hour: 15 },
    ]);
    expect(calls).toEqual([{ name: "fn_personal_visits", args: { p_user: USER_ID } }]);
  });

  it("personalVisits: DB 오류(함수 없음 등)면 500 — 호출부(A4)가 잡는다", async () => {
    const { personalVisits } = await actual();
    const fake = { rpc: () => Promise.resolve({ data: null, error: { message: "function not found" } }) } as unknown as NonNullable<
      Parameters<typeof personalVisits>[1]
    >;
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(personalVisits(USER_ID, fake)).rejects.toMatchObject({ status: 500 });
    } finally {
      spy.mockRestore();
    }
  });

  it("activeSensorIdsAmong: in 조회 1번 + active, 빈 배열이면 조회하지 않는다", async () => {
    const { activeSensorIdsAmong } = await actual();
    const calls: unknown[] = [];
    const fake = {
      from: (table: string) => ({
        select: () => ({
          in: (col: string, vals: unknown) => ({
            eq: (col2: string, v2: unknown) => {
              calls.push({ table, col, vals, col2, v2 });
              return Promise.resolve({ data: [{ id: "S4" }], error: null });
            },
          }),
        }),
      }),
    } as unknown as NonNullable<Parameters<typeof activeSensorIdsAmong>[1]>;
    expect(await activeSensorIdsAmong(["S4", "S5"], fake)).toEqual(new Set(["S4"]));
    expect(calls).toEqual([{ table: "sensors", col: "id", vals: ["S4", "S5"], col2: "active", v2: true }]);
    expect(await activeSensorIdsAmong([], fake)).toEqual(new Set());
    expect(calls).toHaveLength(1);
  });

  it("updateFavoriteSensors: 자기 행의 칸만 통째로 바꾼다", async () => {
    const { updateFavoriteSensors } = await actual();
    const calls: unknown[] = [];
    const fake = {
      from: (table: string) => ({
        update: (patch: unknown) => ({
          eq: (col: string, v: unknown) => {
            calls.push({ table, patch, col, v });
            return Promise.resolve({ data: null, error: null });
          },
        }),
      }),
    } as unknown as NonNullable<Parameters<typeof updateFavoriteSensors>[2]>;
    await updateFavoriteSensors(USER_ID, ["S15", "S4"], fake);
    expect(calls).toEqual([{ table: "users", patch: { favorite_sensor_ids: ["S15", "S4"] }, col: "id", v: USER_ID }]);
  });
});
