// B1 센서 상태 도우미

export type Freshness = "FRESH" | "STALE" | "NO_DATA";

const HOUR_MS = 60 * 60 * 1000;

/** openapi SensorFreshness: 측정 1시간 이내면 FRESH, 그보다 오래되면 STALE, 값이 없으면 NO_DATA (A5와 같은 기준) */
export function freshness(measuredAt: string | null | undefined, now: Date): Freshness {
  if (!measuredAt) return "NO_DATA";
  const t = new Date(measuredAt).getTime();
  if (Number.isNaN(t)) return "NO_DATA";
  return now.getTime() - t <= HOUR_MS ? "FRESH" : "STALE";
}

export type DroppedCounts = { stale: number; duplicate: number; zero: number; out_of_range: number };

/** sync_status.dropped(jsonb)를 openapi Dropped 모양으로 맞춘다. 모르는 키는 버리고 빠진 키는 0 */
export function normalizeDropped(v: unknown): DroppedCounts {
  const o = typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {};
  const n = (k: string) => {
    const x = Number(o[k] ?? 0);
    return Number.isFinite(x) ? Math.trunc(x) : 0;
  };
  return { stale: n("stale"), duplicate: n("duplicate"), zero: n("zero"), out_of_range: n("out_of_range") };
}
