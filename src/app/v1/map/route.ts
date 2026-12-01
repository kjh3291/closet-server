// A5 GET /v1/map — 센서 지도 상태 (openapi getMap)
// state: FRESH(측정 1시간 이내) / STALE(1시간 초과) / NO_DATA(최신값 없음 → 기온·시각 null)
// delayed: 동기화 성공 기록이 없거나 마지막 성공이 5분보다 오래됨

import { requireUser } from "@/lib/auth";
import { handle, json } from "@/lib/errors";
import { toIsoUtc } from "@/lib/time";
import { activeSensorsWithLatest, lastSyncSuccessAt } from "@/lib/user/queries";
import { freshnessOf, isSyncDelayed } from "@/lib/user/sensors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async (req: Request) => {
  await requireUser(req);
  const now = new Date();
  const [sensors, syncedAt] = await Promise.all([activeSensorsWithLatest(), lastSyncSuccessAt()]);
  return json(200, {
    synced_at: syncedAt === null ? null : toIsoUtc(syncedAt),
    delayed: isSyncDelayed(syncedAt, now),
    sensors: sensors.map((s) => ({
      id: s.id,
      name: s.name,
      lat: s.lat,
      lng: s.lng,
      temperature_c: s.latest?.temperature_c ?? null,
      measured_at: s.latest ? toIsoUtc(s.latest.measured_at) : null,
      state: freshnessOf(s.latest?.measured_at ?? null, now),
    })),
  });
});
