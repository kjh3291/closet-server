import { beforeEach, describe, expect, it, vi } from "vitest";
import { state } from "./setup";
import { createFakeDb, req } from "./fake-db";
import { runSync } from "@/lib/jobs/sync-job";
import type { LabReading, SyncAdapter } from "@/lib/jobs/sync-adapter";

vi.mock("@/lib/db", async (orig) => {
  const actual = await orig<typeof import("@/lib/db")>();
  const { state } = await import("./setup");
  return { ...actual, db: () => state.fake.client };
});

import { POST as expirePost } from "@/app/internal/jobs/expire-coupons/route";
import { POST as syncPost } from "@/app/internal/jobs/sync/route";

const JOB = { authorization: "Bearer job-secret" };
const NOW = new Date("2026-12-01T03:00:00Z");
const ZERO = { stale: 0, duplicate: 0, zero: 0, out_of_range: 0 };

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  state.fake = createFakeDb({
    sensors: [{ id: "S1", active: true }, { id: "S2", active: true }, { id: "S3", active: true }, { id: "S8", active: false }],
    sensor_latest: [
      { sensor_id: "S1", temperature_c: 1, eco2_ppm: 400, measured_at: "2026-12-01T02:50:00Z", source: "APP" }, // 더 최신(앱)
      { sensor_id: "S2", temperature_c: 2, eco2_ppm: null, measured_at: "2026-12-01T02:00:00Z", source: "LAB" },
    ],
    sensor_readings: [{ sensor_id: "S2", measured_at: "2026-12-01T02:00:00Z", source: "LAB", temperature_c: 2, eco2_ppm: null }],
    sync_status: [{ id: 1, last_success_at: null, last_failure_at: null, last_error: "이전 오류", dropped: ZERO }],
    coupons: [
      { id: "k1", status: "ISSUED", expires_at: "2026-11-30T00:00:00Z" },
      { id: "k2", status: "ISSUED", expires_at: "2026-11-01T00:00:00Z" },
      { id: "k3", status: "ISSUED", expires_at: "2099-01-01T00:00:00Z" },
      { id: "k4", status: "EXPIRED", expires_at: "2026-10-01T00:00:00Z" },
    ],
  });
  rpcCalls.length = 0;
  state.fake.rpc = (name, args) => {
    rpcCalls.push({ name, args });
    return name === "fn_save_lab_readings" ? fakeSaveLabReadings(args) : { data: null, error: { message: "없는 함수" } };
  };
});

type RpcReading = { sensor_id: string; temperature_c: number; eco2_ppm: number | null; measured_at: string };
const rpcCalls: { name: string; args: Record<string, unknown> }[] = [];

/**
 * fn_save_lab_readings의 가짜. 실제 동작(원자성·더 최근일 때만)은 supabase/tests/sync_readings_test.sql이 검증한다.
 * 여기서는 라우트가 넘기는 인자와 결과 처리만 본다.
 */
function fakeSaveLabReadings(args: Record<string, unknown>) {
  const t = state.fake.tables;
  const input = args.p_readings as RpcReading[];
  const active = new Set(t.sensors!.filter((s) => s.active).map((s) => s.id));
  const known = input.filter((r) => active.has(r.sensor_id));
  let inserted = 0;
  for (const r of known) {
    const dup = t.sensor_readings!.some((x) => x.sensor_id === r.sensor_id && x.measured_at === r.measured_at && x.source === "LAB");
    if (!dup) {
      t.sensor_readings!.push({ ...r, source: "LAB" });
      inserted += 1;
    }
    const cur = t.sensor_latest!.find((l) => l.sensor_id === r.sensor_id);
    if (!cur) t.sensor_latest!.push({ ...r, source: "LAB" });
    else if (Date.parse(String(cur.measured_at)) < Date.parse(r.measured_at)) Object.assign(cur, r, { source: "LAB" });
  }
  return { data: { inserted, unknown: input.length - known.length }, error: null };
}

const adapter = (readings: LabReading[], dropped = { ...ZERO, stale: 2 }): SyncAdapter => ({
  fetchLabLatest: async () => readings,
  preprocess: (raw) => ({ readings: raw, dropped }),
});

describe("정기 작업 인증", () => {
  it("JOB_SECRET이 틀리거나 없으면 401, DB를 건드리지 않는다", async () => {
    for (const headers of [{ authorization: "Bearer wrong" }, {}] as Record<string, string>[]) {
      expect((await expirePost(req("/internal/jobs/expire-coupons", { method: "POST", headers }))).status).toBe(401);
      expect((await syncPost(req("/internal/jobs/sync", { method: "POST", headers }))).status).toBe(401);
    }
    expect(state.fake.calls).toHaveLength(0);
  });
});

describe("C2 쿠폰 만료", () => {
  it("ISSUED이면서 기한이 지난 것만 EXPIRED로, 바꾼 수를 돌려준다", async () => {
    const res = await expirePost(req("/internal/jobs/expire-coupons", { method: "POST", headers: JOB }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ expired: 2 });
    expect(state.fake.tables.coupons!.map((c) => c.status)).toEqual(["EXPIRED", "EXPIRED", "ISSUED", "EXPIRED"]);
    // 다시 불러도 0
    expect(await (await expirePost(req("/internal/jobs/expire-coupons", { method: "POST", headers: JOB }))).json()).toEqual({ expired: 0 });
  });
});

describe("C1 동기화", () => {
  it("성공: DB 함수 하나로 저장하고(인자 모양 확인), 결과·sync_status를 기록", async () => {
    const r = await runSync(
      adapter([
        { sensorId: "S1", temperatureC: 5, eco2Ppm: 500, measuredAt: "2026-12-01T02:40:00Z" }, // 앱 값(02:50)보다 이르다 → 최신값 유지
        { sensorId: "S2", temperatureC: 2, eco2Ppm: null, measuredAt: "2026-12-01T02:00:00Z" }, // 이미 있는 기록 → 중복
        { sensorId: "S2", temperatureC: 3, eco2Ppm: null, measuredAt: "2026-12-01T02:59:00Z" }, // 더 늦다 → 최신값 갱신
        { sensorId: "S3", temperatureC: 4, eco2Ppm: 450, measuredAt: "2026-12-01T02:58:00Z" }, // 최신값 없음 → 새로
        { sensorId: "S99", temperatureC: 9, eco2Ppm: 1, measuredAt: "2026-12-01T02:58:00Z" }, // 모르는 센서 → DB 함수가 건너뜀
        { sensorId: "S8", temperatureC: 9, eco2Ppm: 1, measuredAt: "2026-12-01T02:58:00Z" }, // 꺼진 센서 → 건너뜀
      ]),
      state.fake.client,
      NOW,
    );
    expect(r).toEqual({ ok: true, inserted: 3, dropped: { ...ZERO, stale: 2 } });

    // DB 함수를 한 번만 부르고, 표를 직접 읽거나 쓰지 않는다(읽고-비교하고-쓰는 틈이 없다)
    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0]!.name).toBe("fn_save_lab_readings");
    expect((rpcCalls[0]!.args.p_readings as RpcReading[])[0]).toEqual({
      sensor_id: "S1",
      temperature_c: 5,
      eco2_ppm: 500,
      measured_at: "2026-12-01T02:40:00Z",
    });
    expect(state.fake.calls.filter((c) => c.table === "sensor_readings" || c.table === "sensor_latest" || c.table === "sensors")).toEqual([]);

    const t = state.fake.tables;
    const latest = Object.fromEntries(t.sensor_latest!.map((l) => [l.sensor_id, l]));
    expect(latest.S1).toMatchObject({ temperature_c: 1, source: "APP" });
    expect(latest.S2).toMatchObject({ temperature_c: 3, source: "LAB" });
    expect(latest.S99).toBeUndefined();

    expect(t.sync_status![0]).toMatchObject({
      last_success_at: NOW.toISOString(),
      last_error: null,
      last_failure_at: null,
      dropped: { ...ZERO, stale: 2 },
    });
  });

  it("실패: 연구실이 0건을 주면 DB 함수를 부르지 않고 실패로 기록", async () => {
    await expect(runSync(adapter([], ZERO), state.fake.client, NOW)).rejects.toThrow("쓸 수 있는 연구실 값이 없습니다");
    expect(rpcCalls).toHaveLength(0);
    expect(state.fake.tables.sync_status![0]).toMatchObject({
      last_success_at: null,
      last_failure_at: NOW.toISOString(),
      last_error: "쓸 수 있는 연구실 값이 없습니다 (받은 0건: 오래됨 0, 중복 0, 0값 0, 범위 밖 0, 꺼진·미등록 센서 0)",
    });
  });

  it("실패: 전처리에서 모두 걸러지면 사유별 건수를 남긴다", async () => {
    const all: SyncAdapter = {
      fetchLabLatest: async () => [
        { sensorId: "S1", temperatureC: 5, eco2Ppm: null, measuredAt: "2026-12-01T01:00:00Z" },
        { sensorId: "S2", temperatureC: 5, eco2Ppm: null, measuredAt: "2026-12-01T01:00:00Z" },
        { sensorId: "S3", temperatureC: 0, eco2Ppm: 0, measuredAt: "2026-12-01T02:59:00Z" },
      ],
      preprocess: () => ({ readings: [], dropped: { ...ZERO, stale: 2, zero: 1 } }),
    };
    await expect(runSync(all, state.fake.client, NOW)).rejects.toThrow();
    expect(rpcCalls).toHaveLength(0);
    expect(state.fake.tables.sync_status![0]!.last_error).toBe(
      "쓸 수 있는 연구실 값이 없습니다 (받은 3건: 오래됨 2, 중복 0, 0값 1, 범위 밖 0, 꺼진·미등록 센서 0)",
    );
  });

  it("실패: 남은 값이 모두 꺼졌거나 등록되지 않은 센서 값이면 실패로 기록", async () => {
    await expect(
      runSync(
        adapter(
          [
            { sensorId: "S8", temperatureC: 9, eco2Ppm: 1, measuredAt: "2026-12-01T02:58:00Z" }, // 꺼진 센서
            { sensorId: "S99", temperatureC: 9, eco2Ppm: 1, measuredAt: "2026-12-01T02:58:00Z" }, // 모르는 센서
          ],
          ZERO,
        ),
        state.fake.client,
        NOW,
      ),
    ).rejects.toThrow();
    expect(state.fake.tables.sync_status![0]).toMatchObject({
      last_success_at: null,
      last_error: "쓸 수 있는 연구실 값이 없습니다 (받은 2건: 오래됨 0, 중복 0, 0값 0, 범위 밖 0, 꺼진·미등록 센서 2)",
    });
  });

  it("이미 저장된 측정만 와서 새로 넣은 게 0건이어도 성공 (연구실 값은 정상)", async () => {
    const r = await runSync(
      adapter([{ sensorId: "S2", temperatureC: 2, eco2Ppm: null, measuredAt: "2026-12-01T02:00:00Z" }], ZERO),
      state.fake.client,
      NOW,
    );
    expect(r).toEqual({ ok: true, inserted: 0, dropped: ZERO });
    expect(state.fake.tables.sync_status![0]!.last_success_at).toBe(NOW.toISOString());
  });

  it("같은 센서가 여러 번 와도 최신값은 가장 늦은 측정 하나", async () => {
    await runSync(
      adapter([
        { sensorId: "S3", temperatureC: 7, eco2Ppm: null, measuredAt: "2026-12-01T02:59:00Z" },
        { sensorId: "S3", temperatureC: 6, eco2Ppm: null, measuredAt: "2026-12-01T02:30:00Z" },
      ]),
      state.fake.client,
      NOW,
    );
    expect(state.fake.tables.sensor_latest!.find((l) => l.sensor_id === "S3")).toMatchObject({ temperature_c: 7 });
  });

  it("eCO2가 소수·음수면 그 값만 비우고 저장한다(한 건 때문에 묶음 전체가 실패하지 않게)", async () => {
    const r = await runSync(
      adapter(
        [
          { sensorId: "S1", temperatureC: 3, eco2Ppm: 412.5, measuredAt: "2026-12-01T02:59:00Z" },
          { sensorId: "S2", temperatureC: 4, eco2Ppm: -1, measuredAt: "2026-12-01T02:59:00Z" },
          { sensorId: "S3", temperatureC: 5, eco2Ppm: 600, measuredAt: "2026-12-01T02:59:00Z" },
        ],
        ZERO,
      ),
      state.fake.client,
      NOW,
    );
    expect(r).toEqual({ ok: true, inserted: 3, dropped: ZERO });
    const sent = rpcCalls[0]!.args.p_readings as RpcReading[];
    expect(sent.map((x) => [x.sensor_id, x.temperature_c, x.eco2_ppm])).toEqual([
      ["S1", 3, null],
      ["S2", 4, null],
      ["S3", 5, 600],
    ]);
  });

  it("범위 밖 기온은 저장하지 않고 out_of_range로 센다", async () => {
    const r = await runSync(
      adapter(
        [
          { sensorId: "S3", temperatureC: 80, eco2Ppm: null, measuredAt: "2026-12-01T02:59:00Z" },
          { sensorId: "S1", temperatureC: 4, eco2Ppm: null, measuredAt: "2026-12-01T02:59:00Z" },
        ],
        ZERO,
      ),
      state.fake.client,
      NOW,
    );
    expect(r).toEqual({ ok: true, inserted: 1, dropped: { ...ZERO, out_of_range: 1 } });
    expect((rpcCalls[0]!.args.p_readings as RpcReading[]).map((x) => x.sensor_id)).toEqual(["S1"]);
  });

  it("실패: 범위 밖 기온만 오면 DB 함수를 부르지 않고 실패로 기록", async () => {
    await expect(
      runSync(adapter([{ sensorId: "S3", temperatureC: 80, eco2Ppm: null, measuredAt: "2026-12-01T02:59:00Z" }], ZERO), state.fake.client, NOW),
    ).rejects.toThrow();
    expect(rpcCalls).toHaveLength(0);
    expect(String(state.fake.tables.sync_status![0]!.last_error)).toContain("범위 밖 1");
  });

  it("실패: 가져오기 오류면 last_failure_at·last_error를 남기고 던진다(성공 시각은 그대로)", async () => {
    const failing: SyncAdapter = {
      fetchLabLatest: async () => {
        throw new Error("연구실 API 503");
      },
      preprocess: () => ({ readings: [], dropped: ZERO }),
    };
    await expect(runSync(failing, state.fake.client, NOW)).rejects.toThrow("연구실 API 503");
    expect(state.fake.tables.sync_status![0]).toMatchObject({
      last_success_at: null,
      last_failure_at: NOW.toISOString(),
      last_error: "연구실 API 503",
    });
  });

  it("실패: DB 함수 오류도 기록하고 던진다", async () => {
    state.fake.rpc = () => ({ data: null, error: { message: "permission denied" } });
    await expect(
      runSync(adapter([{ sensorId: "S3", temperatureC: 4, eco2Ppm: null, measuredAt: "2026-12-01T02:58:00Z" }]), state.fake.client, NOW),
    ).rejects.toThrow();
    expect(state.fake.tables.sync_status![0]).toMatchObject({
      last_success_at: null,
      last_failure_at: NOW.toISOString(),
      last_error: "측정값 저장 실패: permission denied",
    });
  });

  it("실패: DB 함수 반환 모양이 다르면 INTERNAL로 기록", async () => {
    state.fake.rpc = () => ({ data: { status: 200 }, error: null });
    await expect(
      runSync(adapter([{ sensorId: "S3", temperatureC: 4, eco2Ppm: null, measuredAt: "2026-12-01T02:58:00Z" }]), state.fake.client, NOW),
    ).rejects.toThrow();
    expect(state.fake.tables.sync_status![0]!.last_failure_at).toBe(NOW.toISOString());
  });

  it("라우트: LAB_API_BASE_URL이 없으면 500 INTERNAL(Error 형식)이고 last_error에 '설정' 문구", async () => {
    const res = await syncPost(req("/internal/jobs/sync", { method: "POST", headers: JOB }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: { code: "INTERNAL", message: expect.any(String) } });
    expect(String(state.fake.tables.sync_status![0]!.last_error)).toContain("LAB_API_BASE_URL");
  });
});
