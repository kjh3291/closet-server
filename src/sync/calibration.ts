// 센서 기온 보정 (담당: 서종혁). 연구실 센서는 실제보다 기온을 높게 재므로 센서별로 일정한 값을 뺀다.
// DB에는 원본을 그대로 저장하고, 사용자에게 보여주거나 추천에 쓸 때만 이 함수를 거친다.
// 저장할 때 빼면 앱이 같은 수집을 다시 보낼 때 내용이 다르다고 보고 409로 거절한다.

import { round2 } from "@/lib/round";

/** 2026-11-27~12-03 센서 시간별 기온과 청주 날씨(Open-Meteo)의 차이 중앙값(℃) */
const OFFSET_C: ReadonlyMap<string, number> = new Map([
  ["S1", 8.7],
  ["S4", 6.4],
  ["S6", 8.8],
  ["S7", 6.2],
  ["S10", 9.2],
  ["S15", 5.8],
  ["S20", 9.7],
  ["S21", 9.8],
  ["S26", 6.6],
  ["S33", 7.9],
]);

/** 센서 원본 기온 → 보정한 기온. 표에 없는 센서는 원본 그대로 */
export function calibrate(sensorId: string, temperatureC: number): number {
  return round2(temperatureC - (OFFSET_C.get(sensorId) ?? 0));
}
