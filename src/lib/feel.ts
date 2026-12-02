// ⚠️ 임시 구현 — src/recommend (담당: 서종혁)가 들어오면 이 파일을 지우고 그쪽을 부른다.
// 함수 모양 제안: kjh3291/closet-project#7. 라우트는 이 파일의 feelTemp·bandOf만 부르므로 교체 지점은 여기 하나다.
//
// 체감 기온 = 센서 기온 + BMI 보정 + 피드백 보정 + 맞춤 요청 보정 (설계 3.5, openapi A4)
// 구간 = openapi Band: B1 <-5, B2 -5~0, B3 0~5, B4 5~10, B5 10~15, B6 >=15 (아래 포함·위 미포함)

export type BmiBand = "THIN" | "NORMAL" | "HEAVY";
export type BandCode = "B1" | "B2" | "B3" | "B4" | "B5" | "B6";

/** openapi BmiBand 설명: THIN -1.0 / NORMAL 0 / HEAVY +1.0 [팀 확인]. 시작 설정 전(null)은 0 */
export function bmiOffset(band: BmiBand | null): number {
  if (band === "THIN") return -1;
  if (band === "HEAVY") return 1;
  return 0;
}

export type FeelInput = {
  temperatureC: number;
  bmiBand: BmiBand | null;
  feedbackOffsetC: number;
  requestOffsetC: number;
};

export type FeelResult = {
  feel_temp_c: number;
  adjustments: { bmi_c: number; feedback_c: number; request_c: number };
};

/** 소수 둘째 자리 반올림(0에서 먼 쪽, Postgres round와 같음). -0은 0으로 */
export function round2(x: number): number {
  const r = (Math.sign(x) * Math.round(Math.abs(x) * 100 + 1e-9)) / 100;
  return r === 0 ? 0 : r;
}

export function feelTemp(input: FeelInput): FeelResult {
  const bmi_c = bmiOffset(input.bmiBand);
  const feedback_c = input.feedbackOffsetC;
  const request_c = input.requestOffsetC;
  return {
    feel_temp_c: round2(input.temperatureC + bmi_c + feedback_c + request_c),
    adjustments: { bmi_c, feedback_c, request_c },
  };
}

export function bandOf(feelC: number): BandCode {
  if (!Number.isFinite(feelC)) throw new RangeError(`체감 기온이 숫자가 아닙니다: ${feelC}`);
  if (feelC < -5) return "B1";
  if (feelC < 0) return "B2";
  if (feelC < 5) return "B3";
  if (feelC < 10) return "B4";
  if (feelC < 15) return "B5";
  return "B6";
}
