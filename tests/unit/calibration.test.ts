import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { calibrate } from "@/sync/calibration";

vi.mock("@/lib/db", () => ({ db: vi.fn(), callFn: vi.fn() }));
const { activeSensorsWithLatest } = await import("@/lib/user/queries");

describe("calibrate", () => {
  it("센서마다 정해진 만큼 낮춘다", () => {
    expect(calibrate("S15", 14)).toBe(8.2);
    expect(calibrate("S20", 14)).toBe(4.3);
  });

  it("영하로 내려가도 소수 둘째 자리로 맞춘다", () => {
    expect(calibrate("S15", 3.12)).toBe(-2.68);
  });

  it("비교하지 않은 센서는 원본 그대로", () => {
    expect(calibrate("S12", 14)).toBe(14);
    expect(calibrate("constructor", 14)).toBe(14);
  });
});

describe("activeSensorsWithLatest (A4 추천·A5 지도)", () => {
  it("DB의 원본 기온을 보정해서 돌려준다. 최신값이 없으면 null 그대로", async () => {
    const latest = { temperature_c: "14.00", measured_at: "2026-12-03T00:25:00Z", source: "LAB" };
    const rows = [
      { id: "S15", name: "가", lat: 36.6, lng: 127.4, sensor_latest: latest },
      { id: "S12", name: "나", lat: 36.6, lng: 127.4, sensor_latest: latest },
      { id: "S1", name: "다", lat: 36.6, lng: 127.4, sensor_latest: null },
    ];
    const supabase = {
      from: () => ({ select: () => ({ eq: async () => ({ data: rows, error: null }) }) }),
    } as unknown as SupabaseClient;

    const sensors = await activeSensorsWithLatest(supabase);

    expect(sensors.map((s) => [s.id, s.latest?.temperature_c ?? null])).toEqual([
      ["S1", null],
      ["S12", 14],
      ["S15", 8.2],
    ]);
  });
});
