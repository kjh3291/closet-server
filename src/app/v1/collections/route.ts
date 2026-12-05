// A6 POST /v1/collections — 수집 업로드·검증, 포인트 적립 (openapi createCollection, 설계 3.6)
//
// 검증 순서(처음 걸린 오류를 돌려준다):
//  1 토큰 401 → 2 같은 request_id: 같은 내용이면 처음 응답 201, 다르면 409 REQUEST_ID_CONFLICT
//  → 3 필드·형식 400 INVALID_FIELD → 4 활성 센서 404 UNKNOWN_SENSOR → 5 기온·eCO2 모두 0 422 SENSOR_READ_FAIL
//  → 6 기온 -30~50 400 OUT_OF_RANGE → 7 측정 시각 400 STALE_PACKET → 8 rssi 422 WEAK_SIGNAL
// 통과하면 체감 기온·구간을 계산해 fn_save_collection에 넘기고, 그 {status, body}를 그대로 돌려준다.
// 2단계는 3단계 전에 본다: 형식이 틀린 재전송이라도 request_id만 맞으면 저장된 결과(201/409)가 우선이다.

import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { callFn } from "@/lib/db";
import { ApiError, handle, json } from "@/lib/errors";
import { round2 } from "@/lib/round";
import { sameContent, withCalibratedTemperature } from "@/lib/user/collection";
import { findCollection, isActiveSensor } from "@/lib/user/queries";
import { COLLECTION_RULES, collectionBody, parse } from "@/lib/validate";
import { bandOf, feelTemp } from "@/recommend";
import { calibrate } from "@/sync/calibration";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** collectionBody.request_id와 같은 기준 */
const requestIdSchema = z.uuid();

export const POST = handle(async (req: Request) => {
  // 1 토큰
  const user = await requireUser(req);

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new ApiError("INVALID_FIELD", "본문이 JSON이 아닙니다");
  }

  // 2 같은 request_id (본문이 객체이고 request_id가 UUID 모양일 때만 찾는다)
  if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
    const body = raw as Record<string, unknown>;
    const rid = requestIdSchema.safeParse(body.request_id);
    if (rid.success) {
      const stored = await findCollection(user.id, rid.data);
      if (stored !== null) {
        if (sameContent(stored, body)) return json(201, withCalibratedTemperature(stored.sensor_id, stored.response));
        throw new ApiError("REQUEST_ID_CONFLICT");
      }
    }
  }

  // 3 필드·형식 (lab_sent 등 모르는 필드는 버린다)
  const c = parse(collectionBody, raw);

  // 4 등록된 활성 센서
  if (!(await isActiveSensor(c.sensor_id))) throw new ApiError("UNKNOWN_SENSOR");

  // 5 센서 읽기 실패
  if (c.temperature_c === 0 && c.eco2_ppm === 0) throw new ApiError("SENSOR_READ_FAIL");

  // 6 기온 범위
  if (c.temperature_c < COLLECTION_RULES.temperatureMinC || c.temperature_c > COLLECTION_RULES.temperatureMaxC) {
    throw new ApiError("OUT_OF_RANGE");
  }

  // 7 측정 시각: 10분보다 오래되었거나 1분보다 미래면 거절 (경계값은 통과)
  const now = Date.now();
  const measuredMs = Date.parse(c.measured_at);
  if (now - measuredMs > COLLECTION_RULES.maxAgeMs || measuredMs - now > COLLECTION_RULES.maxFutureMs) {
    throw new ApiError("STALE_PACKET");
  }

  // 8 신호 세기
  if (c.rssi < COLLECTION_RULES.minRssi) throw new ApiError("WEAK_SIGNAL");

  // DB에는 원본(소수 둘째 자리)을 저장하고, 체감 기온·구간과 응답의 temperature_c는 보정한 기온으로 맞춘다
  const temperature = round2(c.temperature_c);
  const feel = feelTemp({
    temperatureC: calibrate(c.sensor_id, temperature),
    bmiBand: user.bmi_band,
    feedbackOffsetC: user.feedback_offset_c,
    requestOffsetC: user.request_offset_c,
  });

  const { status, body } = await callFn("fn_save_collection", {
    p_user_id: user.id,
    p_request_id: c.request_id,
    p_sensor_id: c.sensor_id,
    p_temperature_c: temperature,
    p_eco2_ppm: c.eco2_ppm,
    p_measured_at: c.measured_at,
    p_rssi: c.rssi,
    p_band: bandOf(feel.feelTempC),
    p_feel_temp_c: feel.feelTempC,
  });
  return json(status, withCalibratedTemperature(c.sensor_id, body));
});
