// 추천 모듈 (담당: 서종혁) — 체감 기온 계산, 구간 판정, 의복 선택. DB·네트워크를 쓰지 않는 순수 함수만 둔다.
// 기준: 11/30 통합 설계 3.5, API 명세 A4. 함수 모양은 kjh3291/closet-project#7 합의안.
//
// 어느 센서 값을 쓸지(300m 안 가장 가까운 센서 / 캠퍼스 중앙값 / NONE)와 owned 표시는 API 라우트가 정한다.

export type Band = "B1" | "B2" | "B3" | "B4" | "B5" | "B6";
export type BmiBand = "THIN" | "NORMAL" | "HEAVY";
export type Slot = "OUTER" | "TOP" | "BOTTOM" | "ACC";

/** DB clothes 테이블(= data/clothes.json)의 한 행 중 추천에 필요한 열 */
export type Cloth = { id: string; name: string; slot: string; style: string; bands: readonly string[] };

export type OutfitItem = { slot: Slot; item_id: string | null; name: string | null };

const SLOTS: readonly Slot[] = ["OUTER", "TOP", "BOTTOM", "ACC"];

/** 선호 스타일이 비어 있을 때(시작 설정 전) 쓰는 순서. 설계 3.5 아우터 표의 열 순서 */
const DEFAULT_STYLE_ORDER = ["MINIMAL", "CASUAL", "STREET", "SPORTY"] as const;

/** 저체중 -1.0℃ / 정상 0.0℃ / 과체중 +1.0℃. 시작 설정 전(null)은 0 */
export function bmiOffset(band: BmiBand | null): number {
  if (band === "THIN") return -1;
  if (band === "HEAVY") return 1;
  return 0;
}

/** 소수 둘째 자리 반올림(0에서 먼 쪽, Postgres round와 같음). -0은 0으로 */
function round2(x: number): number {
  const r = (Math.sign(x) * Math.round(Math.abs(x) * 100 + 1e-9)) / 100;
  return r === 0 ? 0 : r;
}

/** 체감 기온 = 센서 기온 + BMI 보정 + 피드백 보정 + 맞춤 요청 보정 (0.01℃ 단위) */
export function feelTemp(input: {
  temperatureC: number;
  bmiBand: BmiBand | null;
  feedbackOffsetC: number;
  requestOffsetC: number;
}): { feelTempC: number; adjustments: { bmi_c: number; feedback_c: number; request_c: number } } {
  const bmi_c = bmiOffset(input.bmiBand);
  const feedback_c = input.feedbackOffsetC;
  const request_c = input.requestOffsetC;
  return {
    feelTempC: round2(input.temperatureC + bmi_c + feedback_c + request_c),
    adjustments: { bmi_c, feedback_c, request_c },
  };
}

/** B1 -5℃ 미만 … B6 15℃ 이상 (하한 포함, 상한 미포함) */
export function bandOf(feelTempC: number): Band {
  if (!Number.isFinite(feelTempC)) throw new RangeError(`체감 기온이 숫자가 아닙니다: ${feelTempC}`);
  if (feelTempC < -5) return "B1";
  if (feelTempC < 0) return "B2";
  if (feelTempC < 5) return "B3";
  if (feelTempC < 10) return "B4";
  if (feelTempC < 15) return "B5";
  return "B6";
}

/** 구간별 한 줄 안내 (앱 홈 화면에 그대로 보인다). B3는 API 명세 A4 예시 */
const MESSAGES: Record<Band, string> = {
  B1: "매우 추워요. 두꺼운 패딩에 니트 비니까지 단단히 챙겨요.",
  B2: "추워요. 패딩에 목도리를 꼭 둘러요.",
  B3: "아침저녁으로 쌀쌀해요. 코트에 목도리를 챙겨요.",
  B4: "조금 쌀쌀해요. 맨투맨에 아우터를 걸쳐요.",
  B5: "선선해요. 긴팔에 얇은 겉옷 하나 걸쳐요.",
  B6: "포근해요. 반팔에 가벼운 겉옷이면 충분해요.",
};

/** 유효 센서가 없어 추천할 수 없을 때(NONE) 안내 */
export const NO_DATA_MESSAGE = "지금은 주변 기온 정보가 없어요. 잠시 후 다시 확인해 주세요.";

/**
 * 구간에 맞는 부위별 의복 4개(OUTER·TOP·BOTTOM·ACC 순서)와 안내 문구.
 * - 아우터: 구간에 맞는 아우터 중 선호 스타일 순서대로 처음 맞는 것. 선호 스타일에 없으면 기본 순서로,
 *   그래도 없으면(스타일 값이 데이터 실수로 4종이 아닐 때) id 순 첫 번째 아우터
 * - 상의·하의·소품: 스타일과 상관없이 구간에 맞는 공용 의복 (구간마다 1벌)
 * - 맞는 옷이 없으면 item_id·name null (B4~B6 소품)
 * - 같은 조건의 옷이 여럿이면 id 순 첫 번째 → DB에서 읽는 순서와 상관없이 결과가 같다
 * - 옷장 보유 여부는 고르는 데 쓰지 않는다
 */
export function recommend(input: {
  band: Band;
  styles: readonly string[];
  clothes: readonly Cloth[];
}): { outfit: OutfitItem[]; message: string } {
  const fitting = input.clothes
    .filter((c) => c.bands.includes(input.band))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const styleOrder = [...input.styles, ...DEFAULT_STYLE_ORDER];

  const outfit = SLOTS.map((slot): OutfitItem => {
    const candidates = fitting.filter((c) => c.slot === slot);
    const pick =
      slot === "OUTER"
        ? (styleOrder.map((s) => candidates.find((c) => c.style === s)).find((c) => c !== undefined) ?? candidates[0])
        : candidates[0];
    return pick ? { slot, item_id: pick.id, name: pick.name } : { slot, item_id: null, name: null };
  });

  return { outfit, message: MESSAGES[input.band] };
}
