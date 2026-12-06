// C1 연구실 데이터 동기화 본체. 라우트(src/app/internal/jobs/sync)는 이 함수만 부른다.
// 어댑터와 DB 클라이언트를 인자로 받아 테스트에서 가짜로 바꿔 넣는다.
//
// 순서: 가져오기 → 전처리 → 범위·시각 확인 → DB 함수 fn_save_lab_readings(센서 확인·기록 저장·최신값 갱신) → sync_status
// 최신값 "더 최근일 때만" 비교와 쓰기는 DB 함수 안의 한 문장에서 한다. 여기서 읽고 비교하면
// 그 사이에 앱 수집(A6)이 넣은 더 최신 값을 덮을 수 있기 때문이다 (supabase/migrations/20261202000100_sync_readings.sql).
// 실패하면 sync_status에 실패 시각과 오류 문구를 남기고 던진다(라우트가 500 INTERNAL로 응답).

import type { SupabaseClient } from "@supabase/supabase-js";
import { ApiError } from "../errors";
import { checkError } from "../admin2/query";
import type { Dropped, LabReading, SyncAdapter } from "./sync-adapter";

export type SyncResult = { ok: true; inserted: number; dropped: Dropped };

/** sync_status.last_error에 넣는 길이 상한. 관리자 화면(B1)에 그대로 보인다 */
const MAX_ERROR_CHARS = 300;
/** DB check 제약(-30~50)과 같다. 벗어난 값이 섞이면 묶음 저장 전체가 실패하므로 미리 거른다 */
const TEMP_MIN = -30;
const TEMP_MAX = 50;
/** DB eco2_ppm은 integer(int4)이고 0 이상이다. 아닌 값이 하나라도 있으면 묶음 저장 전체가 실패한다 */
const INT4_MAX = 2_147_483_647;
const isValidEco2 = (v: number | null) => v === null || (Number.isInteger(v) && v >= 0 && v <= INT4_MAX);

export async function runSync(adapter: SyncAdapter, supabase: SupabaseClient, now: Date = new Date()): Promise<SyncResult> {
  try {
    const raw = await adapter.fetchLabLatest();
    const { readings, dropped: d } = adapter.preprocess(raw, now);
    const dropped: Dropped = { ...d };

    // 1) DB check 제약(기온 범위)과 시각 형식을 미리 본다. 하나라도 어긋나면 묶음 저장 전체가 실패하기 때문이다
    const valid: LabReading[] = [];
    let badEco2 = 0;
    for (const r of readings) {
      if (!Number.isFinite(r.temperatureC) || r.temperatureC < TEMP_MIN || r.temperatureC > TEMP_MAX) {
        dropped.out_of_range += 1;
        continue;
      }
      if (Number.isNaN(new Date(r.measuredAt).getTime())) {
        dropped.stale += 1;
        continue;
      }
      // eCO2만 이상하면 기온은 쓸 수 있으므로 버리지 않고 eCO2를 비운다(연구실 값은 eCO2가 없을 수 있다)
      if (!isValidEco2(r.eco2Ppm)) {
        badEco2 += 1;
        valid.push({ ...r, eco2Ppm: null });
        continue;
      }
      valid.push(r);
    }
    if (badEco2 > 0) console.warn(`[C1] eCO2가 0 이상의 정수가 아닌 값 ${badEco2}건은 eCO2를 비우고 저장`);

    if (valid.length === 0) throw noUsableValues(raw.length, dropped, 0);

    // 2) 저장. 등록되지 않았거나 꺼진 센서는 DB 함수가 건너뛰고 unknown으로 센다
    //    (openapi Dropped에 맞는 항목이 없어 응답에는 넣지 않고 로그로만 남긴다)
    const saved = await saveLabReadings(supabase, valid);
    const inserted = saved.inserted;
    if (saved.unknown > 0) console.warn(`[C1] 등록되지 않았거나 꺼진 센서 값 ${saved.unknown}건을 건너뜀`);
    // 이미 저장된 측정이라 inserted가 0인 것은 정상이다. 남은 값이 모두 쓸 수 없는 센서 것일 때만 실패로 본다
    if (saved.unknown === valid.length) throw noUsableValues(raw.length, dropped, saved.unknown);

    // 3) 성공 기록
    checkError(
      await supabase
        .from("sync_status")
        .update({ last_success_at: now.toISOString(), last_error: null, dropped })
        .eq("id", 1),
      "C1 sync_status success",
    );
    return { ok: true, inserted, dropped };
  } catch (err) {
    await recordFailure(supabase, now, err);
    throw err;
  }
}

/**
 * 쓸 수 있는 연구실 값이 하나도 없을 때의 오류. 성공으로 기록하면 지도·추천이 멈춰도 sync_status가 정상으로 보여
 * 실패로 남긴다(last_success_at이 멈춰 5분 뒤 지도에 '갱신 지연'). 원인을 찾을 수 있게 사유별 건수를 넣는다.
 */
function noUsableValues(received: number, d: Dropped, unknown: number): Error {
  return new Error(
    `쓸 수 있는 연구실 값이 없습니다 (받은 ${received}건: 오래됨 ${d.stale}, 중복 ${d.duplicate}, 0값 ${d.zero}, ` +
      `범위 밖 ${d.out_of_range}, 꺼진·미등록 센서 ${unknown})`,
  );
}

/** DB 함수 fn_save_lab_readings 호출. 반환 모양이 다르면 INTERNAL */
async function saveLabReadings(supabase: SupabaseClient, readings: LabReading[]): Promise<{ inserted: number; unknown: number }> {
  const { data, error } = await supabase.rpc("fn_save_lab_readings", {
    p_readings: readings.map((r) => ({
      sensor_id: r.sensorId,
      temperature_c: r.temperatureC,
      eco2_ppm: r.eco2Ppm,
      measured_at: r.measuredAt,
    })),
  });
  if (error) {
    console.error("[C1] fn_save_lab_readings 실패", error);
    throw new Error(`측정값 저장 실패: ${typeof error.message === "string" ? error.message : "DB 오류"}`);
  }
  const d = data as { inserted?: unknown; unknown?: unknown } | null;
  if (!d || !Number.isInteger(d.inserted) || !Number.isInteger(d.unknown)) {
    console.error("[C1] fn_save_lab_readings 반환 모양이 {inserted, unknown}이 아님", data);
    throw new ApiError("INTERNAL", "측정값 저장 결과 형식이 올바르지 않습니다");
  }
  return { inserted: d.inserted as number, unknown: d.unknown as number };
}

async function recordFailure(supabase: SupabaseClient, now: Date, err: unknown): Promise<void> {
  const message = err instanceof Error ? err.message : String(err);
  console.error("[C1] 동기화 실패", err);
  try {
    const res = await supabase
      .from("sync_status")
      .update({ last_failure_at: now.toISOString(), last_error: [...message].slice(0, MAX_ERROR_CHARS).join("") })
      .eq("id", 1);
    if (res.error) console.error("[C1] 실패 기록도 실패", res.error);
  } catch (e) {
    console.error("[C1] 실패 기록도 실패", e);
  }
}
