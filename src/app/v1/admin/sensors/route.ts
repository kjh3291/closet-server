// B1 GET /v1/admin/sensors — 센서별 최신값·신선도·오늘 수집 수, 동기화 상태 (FR-15)

import { requireAdmin } from "@/lib/admin";
import { db } from "@/lib/db";
import { handle, json } from "@/lib/errors";
import { kstDate, toIsoUtc } from "@/lib/time";
import { checkError, compareSensorId, fetchAll, num, unwrap } from "@/lib/admin2/query";
import { freshness, normalizeDropped } from "@/lib/admin2/sensors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type SensorRow = { id: string; name: string };
type LatestRow = { sensor_id: string; temperature_c: number | string; measured_at: string; source: "LAB" | "APP" };
type SyncRow = { last_success_at: string | null; last_error: string | null; dropped: unknown };

export const GET = handle(async (req: Request) => {
  await requireAdmin(req);
  const supabase = db();
  const now = new Date();
  const today = kstDate(now);

  // 운영 중인 센서만 보인다(A5 지도와 같은 범위). active=false 센서는 빠진다
  const [sensorsRes, latestRes, syncRes] = await Promise.all([
    supabase.from("sensors").select("id, name").eq("active", true),
    supabase.from("sensor_latest").select("sensor_id, temperature_c, measured_at, source"),
    supabase.from("sync_status").select("last_success_at, last_error, dropped").eq("id", 1).maybeSingle(),
  ]);
  const sensors = unwrap(sensorsRes, "B1 sensors") as SensorRow[];
  const latest = unwrap(latestRes, "B1 sensor_latest") as LatestRow[];
  checkError(syncRes, "B1 sync_status");
  const sync = syncRes.data as SyncRow | null;

  // 오늘(한국 날짜) 수집 수. 테스트 계정도 센다 — 센서가 실제로 쓰이는지 보는 화면이라서
  const todays = await fetchAll<{ id: string; sensor_id: string }>(
    (from, to) => supabase.from("collections").select("id, sensor_id").eq("kst_day", today).order("id").range(from, to),
    "B1 collections",
  );
  const countBySensor = new Map<string, number>();
  for (const c of todays) countBySensor.set(c.sensor_id, (countBySensor.get(c.sensor_id) ?? 0) + 1);

  const latestBySensor = new Map(latest.map((l) => [l.sensor_id, l]));

  return json(200, {
    sync: {
      last_success_at: sync?.last_success_at ? toIsoUtc(sync.last_success_at) : null,
      last_error: sync?.last_error ?? null,
      dropped: normalizeDropped(sync?.dropped),
    },
    sensors: [...sensors]
      .sort((a, b) => compareSensorId(a.id, b.id))
      .map((s) => {
        const l = latestBySensor.get(s.id);
        return {
          id: s.id,
          name: s.name,
          temperature_c: l ? num(l.temperature_c) : null,
          measured_at: l ? toIsoUtc(l.measured_at) : null,
          source: l ? l.source : null,
          state: freshness(l?.measured_at, now),
          collections_today: countBySensor.get(s.id) ?? 0,
        };
      }),
  });
});
