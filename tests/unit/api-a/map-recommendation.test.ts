import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/errors";
import type { SensorWithLatest } from "@/lib/user/sensors";
import { distanceM, median } from "@/lib/user/sensors";
import { req, user } from "./helpers";

vi.mock("@/lib/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/auth")>()), requireUser: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: vi.fn(), callFn: vi.fn() }));
vi.mock("@/lib/user/queries");

const auth = await import("@/lib/auth");
const q = await import("@/lib/user/queries");
const A4 = await import("@/app/v1/recommendation/route");
const A5 = await import("@/app/v1/map/route");

const NOW = new Date("2026-12-03T00:30:00Z");
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString();

const BASE = { lat: 36.6283, lng: 127.4562 };
/** 기준점에서 북쪽으로 m 미터 떨어진 위도 */
const north = (m: number) => BASE.lat + m / 111_195;

function sensor(id: string, lat: number, temp: number | null, measuredAgoMin = 5, source: "LAB" | "APP" = "LAB"): SensorWithLatest {
  return {
    id,
    name: `센서 ${id}`,
    lat,
    lng: BASE.lng,
    latest: temp === null ? null : { temperature_c: temp, measured_at: ago(measuredAgoMin), source },
  };
}

// 설계 3.5 의복 표 일부
const CLOTHES = [
  { id: "coat_wool_01", name: "울 코트", slot: "OUTER", style: "MINIMAL", bands: ["B3", "B4"] },
  { id: "fleece_basic_01", name: "플리스 재킷", slot: "OUTER", style: "CASUAL", bands: ["B3", "B4"] },
  { id: "padding_light_01", name: "경량 패딩", slot: "OUTER", style: "SPORTY", bands: ["B3", "B4"] },
  { id: "padding_short_01", name: "숏패딩", slot: "OUTER", style: "CASUAL", bands: ["B1", "B2"] },
  { id: "knit_basic_01", name: "기본 니트", slot: "TOP", style: "COMMON", bands: ["B2", "B3"] },
  { id: "mtm_basic_01", name: "맨투맨", slot: "TOP", style: "COMMON", bands: ["B4"] },
  { id: "pants_slacks_01", name: "슬랙스", slot: "BOTTOM", style: "COMMON", bands: ["B2", "B3", "B4"] },
  { id: "scarf_gray_01", name: "회색 목도리", slot: "ACC", style: "COMMON", bands: ["B2", "B3"] },
];

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.mocked(auth.requireUser).mockResolvedValue(user()); // THIN(-1) + 피드백 -0.5
  vi.mocked(q.allClothes).mockResolvedValue(CLOTHES);
  vi.mocked(q.ownedItemIds).mockResolvedValue(new Set(["coat_wool_01", "knit_basic_01", "pants_slacks_01", "scarf_gray_01"]));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("A5 GET /v1/map", () => {
  it("FRESH / STALE / NO_DATA, NO_DATA는 기온·시각 null", async () => {
    vi.mocked(q.activeSensorsWithLatest).mockResolvedValue([
      sensor("S1", BASE.lat, 3.1, 60), // 정확히 1시간 → FRESH
      sensor("S2", BASE.lat, 2, 61),
      sensor("S3", BASE.lat, null),
    ]);
    vi.mocked(q.lastSyncSuccessAt).mockResolvedValue("2026-12-03T00:27:00.123+00:00");
    const res = await A5.GET(req("/v1/map"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.synced_at).toBe("2026-12-03T00:27:00Z");
    expect(body.delayed).toBe(false);
    expect(body.sensors).toEqual([
      { id: "S1", name: "센서 S1", lat: BASE.lat, lng: BASE.lng, temperature_c: 3.1, measured_at: "2026-12-02T23:30:00Z", state: "FRESH" },
      { id: "S2", name: "센서 S2", lat: BASE.lat, lng: BASE.lng, temperature_c: 2, measured_at: "2026-12-02T23:29:00Z", state: "STALE" },
      { id: "S3", name: "센서 S3", lat: BASE.lat, lng: BASE.lng, temperature_c: null, measured_at: null, state: "NO_DATA" },
    ]);
  });

  it.each([
    ["2026-12-03T00:25:00Z", false], // 정확히 5분
    ["2026-12-03T00:24:59Z", true],
    [null, true],
  ])("동기화 마지막 성공 %s → delayed %s", async (at, delayed) => {
    vi.mocked(q.activeSensorsWithLatest).mockResolvedValue([]);
    vi.mocked(q.lastSyncSuccessAt).mockResolvedValue(at);
    const body = await (await A5.GET(req("/v1/map"))).json();
    expect(body.delayed).toBe(delayed);
    expect(body.synced_at).toBe(at);
  });

  it("401", async () => {
    vi.mocked(auth.requireUser).mockRejectedValue(new ApiError("UNAUTHORIZED"));
    expect((await A5.GET(req("/v1/map"))).status).toBe(401);
  });
});

describe("A4 GET /v1/recommendation", () => {
  const url = (lat?: number, lng?: number) =>
    lat === undefined ? "/v1/recommendation" : `/v1/recommendation?lat=${lat}&lng=${lng}`;

  it("NEAREST: 300m 안 FRESH 센서 중 가장 가까운 것 (더 가까운 STALE은 건너뜀)", async () => {
    vi.mocked(q.activeSensorsWithLatest).mockResolvedValue([
      sensor("S1", north(20), -10, 90), // 가장 가깝지만 STALE
      sensor("S2", north(48), 3, 5, "APP"),
      sensor("S3", north(150), 20, 5),
    ]);
    const res = await A4.GET(req(url(BASE.lat, BASE.lng)));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.source).toEqual({
      type: "NEAREST",
      sensor_id: "S2",
      name: "센서 S2",
      distance_m: 48,
      temperature_c: 3,
      measured_at: "2026-12-03T00:25:00Z",
      source: "APP",
    });
    expect(body.adjustments).toEqual({ bmi_c: -1, feedback_c: -0.5, request_c: 0 });
    expect(body.feel_temp_c).toBe(1.5);
    expect(body.band).toBe("B3");
    expect(body.outfit).toEqual([
      { slot: "OUTER", item_id: "coat_wool_01", name: "울 코트", owned: true }, // 선호 1순위 MINIMAL
      { slot: "TOP", item_id: "knit_basic_01", name: "기본 니트", owned: true },
      { slot: "BOTTOM", item_id: "pants_slacks_01", name: "슬랙스", owned: true },
      { slot: "ACC", item_id: "scarf_gray_01", name: "회색 목도리", owned: true },
    ]);
    expect(body.message).toBe("아침저녁으로 쌀쌀해요. 코트에 목도리를 챙겨요."); // openapi A4 예시
  });

  it("300m 밖뿐이면 CAMPUS_MEDIAN", async () => {
    vi.mocked(q.activeSensorsWithLatest).mockResolvedValue([sensor("S1", north(301), 4, 5)]);
    const body = await (await A4.GET(req(url(BASE.lat, BASE.lng)))).json();
    expect(body.source.type).toBe("CAMPUS_MEDIAN");
    expect(body.source.temperature_c).toBe(4);
  });

  it("위치 없으면 CAMPUS_MEDIAN: FRESH 값의 중앙값, 센서 정보 null, 측정 시각은 가장 최근", async () => {
    vi.mocked(q.activeSensorsWithLatest).mockResolvedValue([
      sensor("S1", BASE.lat, 10, 30),
      sensor("S2", BASE.lat, 1, 10),
      sensor("S3", BASE.lat, 3, 20),
      sensor("S4", BASE.lat, -20, 120), // STALE는 빠진다
      sensor("S5", BASE.lat, null),
    ]);
    const body = await (await A4.GET(req(url()))).json();
    expect(body.source).toEqual({
      type: "CAMPUS_MEDIAN",
      sensor_id: null,
      name: null,
      distance_m: null,
      temperature_c: 3,
      measured_at: "2026-12-03T00:20:00Z",
      source: null,
    });
    expect(body.feel_temp_c).toBe(1.5);
  });

  it("FRESH 센서가 없으면 NONE: feel_temp_c·band·outfit null, 보정 내역은 있음", async () => {
    vi.mocked(q.activeSensorsWithLatest).mockResolvedValue([sensor("S1", BASE.lat, 3, 61), sensor("S2", BASE.lat, null)]);
    const body = await (await A4.GET(req(url(BASE.lat, BASE.lng)))).json();
    expect(body.source).toEqual({
      type: "NONE",
      sensor_id: null,
      name: null,
      distance_m: null,
      temperature_c: null,
      measured_at: null,
      source: null,
    });
    expect(body.adjustments).toEqual({ bmi_c: -1, feedback_c: -0.5, request_c: 0 });
    expect(body.feel_temp_c).toBeNull();
    expect(body.band).toBeNull();
    expect(body.outfit).toBeNull();
    expect(body.message).toBe("지금은 주변 기온 정보가 없어요. 잠시 후 다시 확인해 주세요.");
    expect(q.allClothes).not.toHaveBeenCalled();
  });

  it.each([
    [1.5, 0, "B3"], // 체감 0℃ → B3 (아래 포함)
    [1.49, -0.01, "B2"],
  ])("구간 경계: 기온 %d → 체감 %d → %s", async (temp, feel, band) => {
    vi.mocked(q.activeSensorsWithLatest).mockResolvedValue([sensor("S1", BASE.lat, temp)]);
    const body = await (await A4.GET(req(url()))).json();
    expect(body.feel_temp_c).toBe(feel);
    expect(body.band).toBe(band);
  });

  it("선호 스타일 아우터가 구간에 없으면 기본 순서(MINIMAL 먼저), 맞는 소품이 없으면 null·owned false", async () => {
    vi.mocked(auth.requireUser).mockResolvedValue(user({ bmi_band: "NORMAL", feedback_offset_c: 0, styles: ["STREET"] }));
    vi.mocked(q.activeSensorsWithLatest).mockResolvedValue([sensor("S1", BASE.lat, 7)]); // B4
    const body = await (await A4.GET(req(url()))).json();
    expect(body.band).toBe("B4");
    expect(body.outfit[0]).toEqual({ slot: "OUTER", item_id: "coat_wool_01", name: "울 코트", owned: true });
    expect(body.outfit[1]).toEqual({ slot: "TOP", item_id: "mtm_basic_01", name: "맨투맨", owned: false });
    expect(body.outfit[3]).toEqual({ slot: "ACC", item_id: null, name: null, owned: false });
  });

  it("선호 순서대로 고른다 (CASUAL 먼저)", async () => {
    vi.mocked(auth.requireUser).mockResolvedValue(user({ styles: ["SPORTY", "CASUAL"] }));
    vi.mocked(q.activeSensorsWithLatest).mockResolvedValue([sensor("S1", BASE.lat, 3)]);
    const body = await (await A4.GET(req(url()))).json();
    expect(body.outfit[0].item_id).toBe("padding_light_01");
  });

  it("선호 스타일이 없으면 id 순이 아니라 MINIMAL·CASUAL·STREET·SPORTY 순으로 고른다", async () => {
    vi.mocked(auth.requireUser).mockResolvedValue(user({ bmi_band: "NORMAL", feedback_offset_c: 0, styles: [] }));
    vi.mocked(q.allClothes).mockResolvedValue([
      { id: "cardigan_thin_01", name: "얇은 가디건", slot: "OUTER", style: "CASUAL", bands: ["B5", "B6"] },
      { id: "jacket_tailored_01", name: "테일러드 재킷", slot: "OUTER", style: "MINIMAL", bands: ["B5", "B6"] },
    ]);
    vi.mocked(q.activeSensorsWithLatest).mockResolvedValue([sensor("S1", BASE.lat, 12)]); // B5
    const body = await (await A4.GET(req(url()))).json();
    expect(body.band).toBe("B5");
    expect(body.outfit[0]).toEqual({ slot: "OUTER", item_id: "jacket_tailored_01", name: "테일러드 재킷", owned: false });
  });

  it("lat만 보내면 400 INVALID_FIELD", async () => {
    const res = await A4.GET(req("/v1/recommendation?lat=36.6"));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("INVALID_FIELD");
  });
});

describe("거리·중앙값", () => {
  it("하버사인: 위도 0.001도 ≈ 111m", () => {
    expect(Math.round(distanceM(36.6283, 127.4562, 36.6293, 127.4562))).toBe(111);
  });
  it("중앙값: 짝수 개는 가운데 두 값의 평균", () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([1.11, 1.12])).toBe(1.12); // 1.115 → 반올림
  });
});
