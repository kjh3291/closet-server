// A4 스위치 RECOMMENDATION_MODEL (명세 v2.1 §2·§4·§6). 원래 동작은 map-recommendation.test.ts가 그대로 본다.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/errors";
import type { SensorWithLatest } from "@/lib/user/sensors";
import { USER_ID, req, user } from "./helpers";

vi.mock("@/lib/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/auth")>()), requireUser: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: vi.fn(), callFn: vi.fn() }));
vi.mock("@/lib/user/queries");

const auth = await import("@/lib/auth");
const q = await import("@/lib/user/queries");
const A4 = await import("@/app/v1/recommendation/route");

const NOW = new Date("2026-12-11T00:40:00Z"); // 한국 09:40
const BASE = { lat: 36.6283, lng: 127.4562 };
const URL_POS = `/v1/recommendation?lat=${BASE.lat}&lng=${BASE.lng}`;

function sensor(id: string, temp: number | null, ageMin = 0): SensorWithLatest {
  return {
    id,
    name: `${id.slice(1)}번`,
    // S4만 기준점 위, 나머지는 1km 북쪽 (NEAREST면 S4)
    lat: id === "S4" ? BASE.lat : BASE.lat + 0.01,
    lng: BASE.lng,
    latest: temp === null ? null : { temperature_c: temp, measured_at: new Date(NOW.getTime() - ageMin * 60_000).toISOString(), source: "LAB" },
  };
}
const SENSORS = [sensor("S4", 11), sensor("S7", 9), sensor("S21", 8)];
const daysAgo = (n: number) => new Date(Date.UTC(2026, 11, 11) - n * 86_400_000).toISOString().slice(0, 10);
const VISITS = [
  ...[1, 2, 3, 4, 5, 6].map((n) => ({ sensor_id: "S4", kst_day: daysAgo(n), kst_hour: 9 })),
  { sensor_id: "S4", kst_day: daysAgo(7), kst_hour: 20 },
  { sensor_id: "S4", kst_day: daysAgo(8), kst_hour: 20 },
  ...[1, 2, 3, 4, 5].map((n) => ({ sensor_id: "S7", kst_day: daysAgo(n), kst_hour: 15 })),
];

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.mocked(auth.requireUser).mockResolvedValue(user());
  vi.mocked(q.allClothes).mockResolvedValue([]);
  vi.mocked(q.ownedItemIds).mockResolvedValue(new Set());
  vi.mocked(q.activeSensorsWithLatest).mockResolvedValue(SENSORS);
  vi.mocked(q.favoriteSensorIds).mockResolvedValue(["S4", "S7", "S21"]);
  vi.mocked(q.personalVisits).mockResolvedValue(VISITS);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function get(url = URL_POS) {
  const res = await A4.GET(req(url));
  return { status: res.status, body: await res.json() };
}

/** 스위치 없이(원래 방식) 받은 응답 */
async function baseline(url = URL_POS) {
  vi.stubEnv("RECOMMENDATION_MODEL", "");
  const r = await get(url);
  vi.unstubAllEnvs();
  return r;
}

describe("스위치 꺼짐: 원래 방식 그대로", () => {
  it.each(["", "nearest", "PERSONAL", "weird"])("RECOMMENDATION_MODEL=%j → NEAREST, weighting 키 없음, 새 칸·수집 기록을 읽지 않는다", async (v) => {
    vi.stubEnv("RECOMMENDATION_MODEL", v);
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.source).toEqual({
      type: "NEAREST",
      sensor_id: "S4",
      name: "4번",
      distance_m: 0,
      temperature_c: 11,
      measured_at: "2026-12-11T00:40:00Z",
      source: "LAB",
    });
    expect("weighting" in body.source).toBe(false);
    expect(q.favoriteSensorIds).not.toHaveBeenCalled();
    expect(q.personalVisits).not.toHaveBeenCalled();
  });

  it("변수가 아예 없어도 같다", async () => {
    vi.stubEnv("RECOMMENDATION_MODEL", undefined);
    const { body } = await get();
    expect(body.source.type).toBe("NEAREST");
    expect(q.favoriteSensorIds).not.toHaveBeenCalled();
    expect(q.personalVisits).not.toHaveBeenCalled();
  });
});

describe("스위치 personal", () => {
  beforeEach(() => vi.stubEnv("RECOMMENDATION_MODEL", "personal"));

  it("PERSONAL: 가중 평균 10.40, 위치를 쓰지 않는다(distance_m null), 대표 센서의 시각·출처, weighting", async () => {
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.source).toEqual({
      type: "PERSONAL",
      sensor_id: "S4",
      name: "4번",
      distance_m: null,
      temperature_c: 10.4,
      measured_at: "2026-12-11T00:40:00Z",
      source: "LAB",
      weighting: {
        model: "personal-v1",
        basis: "FAVORITES",
        fallback: null,
        selected_count: 3,
        used_count: 3,
        contributors: [
          { sensor_id: "S4", name: "4번", temperature_c: 11, weight_pct: 74, reason: "OFTEN_NOW", age_min: 0 },
          { sensor_id: "S7", name: "7번", temperature_c: 9, weight_pct: 17, reason: "OTHER_TIMES", age_min: 0 },
          { sensor_id: "S21", name: "21번", temperature_c: 8, weight_pct: 9, reason: "SELECTED", age_min: 0 },
        ],
      },
    });
    // 체감 기온은 기준 기온 10.40에서: THIN(-1) + 피드백(-0.5)
    expect(body.feel_temp_c).toBe(8.9);
    expect(q.favoriteSensorIds).toHaveBeenCalledWith(USER_ID);
    expect(q.personalVisits).toHaveBeenCalledWith(USER_ID);
    expect(q.activeSensorsWithLatest).toHaveBeenCalledTimes(1);
  });

  it("개인화 입력 읽기는 센서 조회와 동시에 시작한다", async () => {
    let sensorsResolved = false;
    let visitsCalledBeforeSensors = false;
    vi.mocked(q.activeSensorsWithLatest).mockImplementation(async () => {
      await Promise.resolve();
      sensorsResolved = true;
      return SENSORS;
    });
    vi.mocked(q.personalVisits).mockImplementation(async () => {
      visitsCalledBeforeSensors = !sensorsResolved;
      return VISITS;
    });
    await get();
    expect(visitsCalledBeforeSensors).toBe(true);
  });

  it("HISTORY: 고르지 않았으면 수집 기록(2일 이상) 센서", async () => {
    vi.mocked(q.favoriteSensorIds).mockResolvedValue([]);
    const { body } = await get();
    expect(body.source.type).toBe("PERSONAL");
    expect(body.source.weighting.basis).toBe("HISTORY");
    expect(body.source.weighting.contributors.map((c: { sensor_id: string }) => c.sensor_id)).toEqual(["S4", "S7"]);
  });

  it("후보가 없으면 원래 방식 결과 + weighting null", async () => {
    const before = await baseline();
    vi.stubEnv("RECOMMENDATION_MODEL", "personal");
    vi.mocked(q.favoriteSensorIds).mockResolvedValue([]);
    vi.mocked(q.personalVisits).mockResolvedValue([]);
    const { body } = await get();
    expect(body).toEqual({ ...before.body, source: { ...before.body.source, weighting: null } });
  });

  it("후보가 모두 오래되면 원래 방식(NEAREST) + fallback 모양", async () => {
    vi.mocked(q.favoriteSensorIds).mockResolvedValue(["S7", "S21"]);
    vi.mocked(q.activeSensorsWithLatest).mockResolvedValue([sensor("S4", 11), sensor("S7", 9, 61), sensor("S21", null)]);
    const { body } = await get();
    expect(body.source).toEqual({
      type: "NEAREST",
      sensor_id: "S4",
      name: "4번",
      distance_m: 0,
      temperature_c: 11,
      measured_at: "2026-12-11T00:40:00Z",
      source: "LAB",
      weighting: {
        model: "personal-v1",
        basis: "FAVORITES",
        fallback: "FAVORITES_STALE",
        selected_count: 2,
        used_count: 0,
        contributors: [],
      },
    });
  });

  it("fallback + NONE: 체감 기온·옷 null", async () => {
    vi.mocked(q.activeSensorsWithLatest).mockResolvedValue([sensor("S4", 11, 90), sensor("S7", 9, 90), sensor("S21", 8, 90)]);
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.source.type).toBe("NONE");
    expect(body.source.weighting.fallback).toBe("FAVORITES_STALE");
    expect(body.feel_temp_c).toBeNull();
  });

  it.each([
    ["자주 가는 곳", () => vi.mocked(q.favoriteSensorIds).mockRejectedValue(new ApiError("INTERNAL"))],
    ["수집 기록", () => vi.mocked(q.personalVisits).mockRejectedValue(new ApiError("INTERNAL"))],
    ["예상 못 한 오류", () => vi.mocked(q.personalVisits).mockRejectedValue(new TypeError("boom"))],
  ])("%s 읽기가 실패하면 원래 결과로 200 (weighting 없음)", async (_name, breakIt) => {
    const before = await baseline();
    vi.stubEnv("RECOMMENDATION_MODEL", "personal");
    breakIt();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { status, body } = await get();
      expect(status).toBe(200);
      expect(body).toEqual(before.body);
      expect(spy).toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it("센서 조회 자체가 실패하면 원래 방식과 같이 500", async () => {
    vi.mocked(q.activeSensorsWithLatest).mockRejectedValue(new ApiError("INTERNAL"));
    expect((await get()).status).toBe(500);
  });

  it("시험 센서(S901)를 골라도 쓰지 않는다", async () => {
    vi.mocked(q.favoriteSensorIds).mockResolvedValue(["S901", "S21"]);
    vi.mocked(q.activeSensorsWithLatest).mockResolvedValue([...SENSORS, sensor("S901", 30)]);
    const { body } = await get();
    expect(body.source.temperature_c).toBe(8);
    expect(body.source.weighting.selected_count).toBe(1);
  });
});
