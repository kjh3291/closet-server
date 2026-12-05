import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/errors";
import type { StoredCollection } from "@/lib/user/queries";
import { USER_ID, req, user } from "./helpers";

vi.mock("@/lib/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/auth")>()), requireUser: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: vi.fn(), callFn: vi.fn() }));
vi.mock("@/lib/user/queries");

const auth = await import("@/lib/auth");
const dbm = await import("@/lib/db");
const q = await import("@/lib/user/queries");
const A6 = await import("@/app/v1/collections/route");

const NOW = new Date("2026-12-03T00:15:00Z");
const RID = "0b6e41c2-7d3a-4f5e-9a1b-2c3d4e5f6a7b";

function body(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    request_id: RID,
    sensor_id: "S12",
    temperature_c: 3.12,
    eco2_ppm: 612,
    measured_at: "2026-12-03T00:12:30Z",
    rssi: -67,
    lab_sent: true, // 앱이 보내는 모르는 필드 → 버린다
    ...over,
  };
}

const STORED_RESPONSE = { collection_id: "9d2a18f4-0000-4000-8000-000000000000", points_earned: 100 };
const STORED: StoredCollection = {
  sensor_id: "S12",
  temperature_c: 3.12,
  eco2_ppm: 612,
  measured_at: "2026-12-03T00:12:30+00:00",
  rssi: -67,
  response: STORED_RESPONSE,
};

const post = (b: unknown) => A6.POST(req("/v1/collections", { method: "POST", body: b }));
const postRaw = (raw: string) => A6.POST(req("/v1/collections", { method: "POST", raw }));

async function expectError(res: Response, status: number, code: string) {
  expect(res.status).toBe(status);
  expect((await res.json()).error.code).toBe(code);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.mocked(auth.requireUser).mockResolvedValue(user()); // THIN -1, 피드백 -0.5
  vi.mocked(q.findCollection).mockResolvedValue(null);
  vi.mocked(q.isActiveSensor).mockResolvedValue(true);
  vi.mocked(dbm.callFn).mockResolvedValue({ status: 201, body: { ok: true } });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("A6 검증 순서 (설계 3.6)", () => {
  it("1 토큰: 본문이 틀려도 401이 먼저, DB 조회 없음", async () => {
    vi.mocked(auth.requireUser).mockRejectedValue(new ApiError("UNAUTHORIZED"));
    await expectError(await postRaw("{bad"), 401, "UNAUTHORIZED");
    expect(q.findCollection).not.toHaveBeenCalled();
  });

  it("2 같은 request_id·같은 내용 → 저장된 처음 응답 201 (표기가 달라도 같은 값, 이후 단계·저장 안 함)", async () => {
    vi.mocked(q.findCollection).mockResolvedValue(STORED);
    // 같은 순간을 +09:00으로, 기온은 3.120 → 같은 내용. 10분이 지나 재전송해도(7단계에 걸릴 시각) 처음 응답
    vi.setSystemTime(new Date("2026-12-03T01:00:00Z"));
    const res = await post(body({ measured_at: "2026-12-03T09:12:30.000+09:00", temperature_c: 3.12 }));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual(STORED_RESPONSE);
    expect(q.findCollection).toHaveBeenCalledWith(USER_ID, RID);
    expect(q.isActiveSensor).not.toHaveBeenCalled();
    expect(dbm.callFn).not.toHaveBeenCalled();
  });

  it.each([
    ["sensor_id", { sensor_id: "S13" }],
    ["temperature_c", { temperature_c: 3.13 }],
    ["eco2_ppm", { eco2_ppm: 613 }],
    ["measured_at", { measured_at: "2026-12-03T00:12:31Z" }],
    ["rssi", { rssi: -66 }],
  ])("2 같은 request_id·다른 %s → 409 REQUEST_ID_CONFLICT", async (_f, over) => {
    vi.mocked(q.findCollection).mockResolvedValue(STORED);
    await expectError(await post(body(over)), 409, "REQUEST_ID_CONFLICT");
    expect(dbm.callFn).not.toHaveBeenCalled();
  });

  it("2가 3보다 먼저: 같은 request_id에 형식이 틀린 필드가 있으면 400이 아니라 409", async () => {
    vi.mocked(q.findCollection).mockResolvedValue(STORED);
    await expectError(await post(body({ eco2_ppm: "612" })), 409, "REQUEST_ID_CONFLICT");
  });

  it("2가 3보다 먼저: 같은 내용이면 필수가 아닌 필드가 틀려도 저장된 응답", async () => {
    vi.mocked(q.findCollection).mockResolvedValue(STORED);
    const res = await post(body({ lab_sent: "not-a-bool" }));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual(STORED_RESPONSE);
  });

  it("3 형식: 처음 보는 request_id에 형식 오류 → 400 INVALID_FIELD (센서 조회 전)", async () => {
    vi.mocked(q.isActiveSensor).mockResolvedValue(false);
    await expectError(await post(body({ rssi: "-67" })), 400, "INVALID_FIELD");
    expect(q.isActiveSensor).not.toHaveBeenCalled();
  });

  it.each([
    ["JSON 아님", "{bad"],
    ["배열", "[]"],
    ["request_id 없음", JSON.stringify(body({ request_id: undefined }))],
    ["request_id가 UUID 아님", JSON.stringify(body({ request_id: "abc" }))],
    ["eco2_ppm 소수", JSON.stringify(body({ eco2_ppm: 1.5 }))],
    ["rssi 양수", JSON.stringify(body({ rssi: 3 }))],
    ["measured_at 형식", JSON.stringify(body({ measured_at: "어제" }))],
  ])("3 형식: %s → 400 INVALID_FIELD", async (_n, raw) => {
    await expectError(await postRaw(raw), 400, "INVALID_FIELD");
    expect(dbm.callFn).not.toHaveBeenCalled();
  });

  it("4 센서: 미등록·비활성 → 404 UNKNOWN_SENSOR (5단계 조건도 걸려 있어도)", async () => {
    vi.mocked(q.isActiveSensor).mockResolvedValue(false);
    await expectError(await post(body({ temperature_c: 0, eco2_ppm: 0 })), 404, "UNKNOWN_SENSOR");
    expect(q.isActiveSensor).toHaveBeenCalledWith("S12");
  });

  it("5 기온·eCO2 모두 0 → 422 SENSOR_READ_FAIL (7·8단계 조건도 걸려 있어도)", async () => {
    await expectError(
      await post(body({ temperature_c: 0, eco2_ppm: 0, measured_at: "2026-12-02T00:00:00Z", rssi: -99 })),
      422,
      "SENSOR_READ_FAIL",
    );
  });

  it("5 하나만 0이면 통과", async () => {
    expect((await post(body({ temperature_c: 0 }))).status).toBe(201);
    expect((await post(body({ eco2_ppm: 0 }))).status).toBe(201);
  });

  it.each([-30.01, 50.01])("6 기온 %d → 400 OUT_OF_RANGE (7단계 조건도 걸려 있어도)", async (t) => {
    await expectError(await post(body({ temperature_c: t, measured_at: "2026-12-02T00:00:00Z" })), 400, "OUT_OF_RANGE");
  });

  it.each([-30, 50])("6 경계 %d는 통과", async (t) => {
    expect((await post(body({ temperature_c: t }))).status).toBe(201);
  });

  it.each([
    ["10분 1초 전", "2026-12-03T00:04:59Z"],
    ["1분 1초 뒤", "2026-12-03T00:16:01Z"],
  ])("7 측정 시각 %s → 400 STALE_PACKET (8단계 조건도 걸려 있어도)", async (_n, at) => {
    await expectError(await post(body({ measured_at: at, rssi: -99 })), 400, "STALE_PACKET");
  });

  it.each([
    ["정확히 10분 전", "2026-12-03T00:05:00Z"],
    ["정확히 1분 뒤", "2026-12-03T00:16:00Z"],
  ])("7 경계 %s는 통과", async (_n, at) => {
    expect((await post(body({ measured_at: at }))).status).toBe(201);
  });

  it("8 rssi -81 → 422 WEAK_SIGNAL, -80은 통과", async () => {
    await expectError(await post(body({ rssi: -81 })), 422, "WEAK_SIGNAL");
    expect(dbm.callFn).not.toHaveBeenCalled();
    expect((await post(body({ rssi: -80 }))).status).toBe(201);
  });
});

describe("A6 저장", () => {
  it("fn_save_collection에 p_ 인자를 넘기고 (lab_sent 제외) 결과를 그대로 돌려준다", async () => {
    const result = { collection_id: "x", band: "B3", feel_temp_c: 1.62 };
    vi.mocked(dbm.callFn).mockResolvedValue({ status: 201, body: result });
    const res = await post(body());
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual(result);
    expect(dbm.callFn).toHaveBeenCalledTimes(1);
    expect(dbm.callFn).toHaveBeenCalledWith("fn_save_collection", {
      p_user_id: USER_ID,
      p_request_id: RID,
      p_sensor_id: "S12",
      p_temperature_c: 3.12,
      p_eco2_ppm: 612,
      p_measured_at: "2026-12-03T00:12:30Z",
      p_rssi: -67,
      p_band: "B3", // 3.12 - 1 - 0.5 = 1.62
      p_feel_temp_c: 1.62,
    });
  });

  it("기온은 소수 둘째 자리로 맞춰 계산한다, 구간 경계(체감 0℃ → B3)", async () => {
    await post(body({ temperature_c: 1.499999 }));
    const args = vi.mocked(dbm.callFn).mock.calls[0]![1];
    expect(args).toMatchObject({ p_temperature_c: 1.5, p_feel_temp_c: 0, p_band: "B3" });
  });

  it("보정하는 센서: DB에는 원본을 넘기고, 체감·구간·응답 기온은 보정값으로", async () => {
    vi.mocked(dbm.callFn).mockResolvedValue({ status: 201, body: { collection_id: "x", temperature_c: 14 } });
    const res = await post(body({ sensor_id: "S15", temperature_c: 14 }));
    expect(await res.json()).toEqual({ collection_id: "x", temperature_c: 8.2 });
    // 14 - 5.8(S15) - 1 - 0.5 = 6.7
    expect(vi.mocked(dbm.callFn).mock.calls[0]![1]).toMatchObject({ p_temperature_c: 14, p_feel_temp_c: 6.7, p_band: "B4" });
  });

  it("보정하는 센서의 재전송: 원본으로 같은 내용인지 보고, 처음 응답과 같은 보정값을 돌려준다", async () => {
    vi.mocked(q.findCollection).mockResolvedValue({
      ...STORED,
      sensor_id: "S15",
      temperature_c: 14,
      response: { collection_id: "x", temperature_c: 14 },
    });
    const res = await post(body({ sensor_id: "S15", temperature_c: 14 }));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ collection_id: "x", temperature_c: 8.2 });
  });

  it("DB가 돌려준 오류(잠금 안 재확인 404·409)도 그대로", async () => {
    const err = { error: { code: "UNKNOWN_SENSOR", message: "등록되지 않은 센서입니다" } };
    vi.mocked(dbm.callFn).mockResolvedValue({ status: 404, body: err });
    const res = await post(body());
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual(err);
  });
});
