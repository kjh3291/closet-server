// 센서 상태·기준 센서 고르기 (A4 추천, A5 지도). DB를 부르지 않는 순수 계산만 둔다.
// 규칙: 설계 3.5 "기준 센서 기온", openapi SensorFreshness·Recommendation.source

import { round2 } from "@/lib/round";
import { toIsoUtc } from "@/lib/time";

/** 측정 후 이 시간 안이면 FRESH (설계 3.5 "측정 후 1시간 이내") */
export const FRESH_MS = 60 * 60 * 1000;
/** 기준 센서 반경 (설계 3.5 "반경 300m") */
export const NEAREST_RADIUS_M = 300;
/** 동기화가 이 시간보다 오래 성공하지 못하면 지도에 갱신 지연 (설계 5.3 A5 "5분 넘게 실패") */
export const SYNC_DELAY_MS = 5 * 60 * 1000;

export type Freshness = "FRESH" | "STALE" | "NO_DATA";
export type DataFrom = "LAB" | "APP";

/** sensors + sensor_latest 를 합친 한 줄. 최신값이 없으면 latest는 null */
export type SensorWithLatest = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  latest: { temperature_c: number; measured_at: string; source: DataFrom } | null;
};

/** 최신값 상태. 측정 시각이 미래여도(시계 차이) FRESH로 본다 */
export function freshnessOf(measuredAt: string | null, now: Date): Freshness {
  if (measuredAt === null) return "NO_DATA";
  const age = now.getTime() - new Date(measuredAt).getTime();
  return age <= FRESH_MS ? "FRESH" : "STALE";
}

/** 동기화 지연: 성공 기록이 없거나 마지막 성공이 5분보다 오래됨 */
export function isSyncDelayed(lastSuccessAt: string | null, now: Date): boolean {
  if (lastSuccessAt === null) return true;
  return now.getTime() - new Date(lastSuccessAt).getTime() > SYNC_DELAY_MS;
}

/** 두 좌표 사이 거리(m), 하버사인 공식 */
export function distanceM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** 중앙값. 개수가 짝수면 가운데 두 값의 평균(소수 둘째 자리) */
export function median(values: number[]): number {
  if (values.length === 0) throw new RangeError("빈 목록의 중앙값은 없습니다");
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : round2((s[mid - 1]! + s[mid]!) / 2);
}

/** openapi Recommendation.source */
export type RecommendationSource = {
  type: "NEAREST" | "CAMPUS_MEDIAN" | "NONE";
  sensor_id: string | null;
  name: string | null;
  distance_m: number | null;
  temperature_c: number | null;
  measured_at: string | null;
  source: DataFrom | null;
};

/**
 * 기준 기온 고르기 (설계 3.5):
 * 위치가 있으면 300m 안 가장 가까운 FRESH 센서(NEAREST) → 없거나 위치가 없으면 FRESH 센서 기온의 중앙값(CAMPUS_MEDIAN)
 * → FRESH 센서가 하나도 없으면 NONE.
 */
export function pickSource(
  sensors: SensorWithLatest[],
  pos: { lat: number; lng: number } | null,
  now: Date,
): RecommendationSource {
  const fresh = sensors.filter(
    (s): s is SensorWithLatest & { latest: NonNullable<SensorWithLatest["latest"]> } =>
      s.latest !== null && freshnessOf(s.latest.measured_at, now) === "FRESH",
  );

  if (pos !== null) {
    let best: { s: (typeof fresh)[number]; d: number } | null = null;
    for (const s of fresh) {
      const d = distanceM(pos.lat, pos.lng, s.lat, s.lng);
      if (d <= NEAREST_RADIUS_M && (best === null || d < best.d)) best = { s, d };
    }
    if (best !== null) {
      return {
        type: "NEAREST",
        sensor_id: best.s.id,
        name: best.s.name,
        distance_m: Math.round(best.d),
        temperature_c: best.s.latest.temperature_c,
        measured_at: toIsoUtc(best.s.latest.measured_at),
        source: best.s.latest.source,
      };
    }
  }

  if (fresh.length === 0) {
    return { type: "NONE", sensor_id: null, name: null, distance_m: null, temperature_c: null, measured_at: null, source: null };
  }

  // 중앙값은 특정 센서 값이 아니므로 센서 정보·출처는 null, 측정 시각은 그중 가장 최근 것
  const latestMs = Math.max(...fresh.map((s) => new Date(s.latest.measured_at).getTime()));
  return {
    type: "CAMPUS_MEDIAN",
    sensor_id: null,
    name: null,
    distance_m: null,
    temperature_c: median(fresh.map((s) => s.latest.temperature_c)),
    measured_at: toIsoUtc(latestMs),
    source: null,
  };
}
