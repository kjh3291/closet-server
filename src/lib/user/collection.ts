// A6 같은 request_id 재전송 판단 (설계 3.6 2단계). 라우트 파일은 Next.js 규칙상 핸들러 외 export를 둘 수 없어 따로 둔다.

import { round2 } from "@/lib/round";
import { calibrate } from "@/sync/calibration";
import type { StoredCollection } from "./queries";

/** 수집 응답의 기온(DB에는 원본으로 저장됨)을 보정값으로 바꾼다. 기온이 없는 본문(오류 등)은 그대로 */
export function withCalibratedTemperature(sensorId: string, body: unknown): unknown {
  if (typeof body !== "object" || body === null || !("temperature_c" in body)) return body;
  return { ...body, temperature_c: calibrate(sensorId, Number(body.temperature_c)) };
}

/** 저장된 수집과 이번 요청이 같은 내용인가 (값으로 비교. 형식이 틀린 값은 다르다고 본다) */
export function sameContent(stored: StoredCollection, body: Record<string, unknown>): boolean {
  const { sensor_id, temperature_c, eco2_ppm, measured_at, rssi } = body;
  if (typeof sensor_id !== "string" || sensor_id !== stored.sensor_id) return false;
  // DB는 기온을 소수 둘째 자리로 저장하므로 같은 기준으로 맞춰 비교한다
  if (typeof temperature_c !== "number" || round2(temperature_c) !== round2(stored.temperature_c)) return false;
  if (typeof eco2_ppm !== "number" || eco2_ppm !== stored.eco2_ppm) return false;
  if (typeof rssi !== "number" || rssi !== stored.rssi) return false;
  // 시각은 표기(Z·+09:00·밀리초)가 달라도 같은 순간이면 같다
  if (typeof measured_at !== "string") return false;
  const t = Date.parse(measured_at);
  return !Number.isNaN(t) && t === Date.parse(stored.measured_at);
}
