// 개인화 가중 모델(Lv2) — A4 RECOMMENDATION_MODEL=personal 일 때 기준 기온 고르기. DB를 부르지 않는 순수 계산만 둔다.
// 규칙: 명세 v2.1 "개인화 가중 모델" §1·§4
//   ① 후보  고른 곳(FAVORITES) → 없으면 최근 30일 중 서로 다른 2일 이상 수집한 센서(HISTORY) → 없으면 지금 방식(pickSource)
//   ② 행동 가중 b = 1 + h + 0.2a   (h: 지금 ±2시간에 수집한 날 수, a: 수집한 날 수. 횟수가 아니라 '날' 수)
//   ③ 품질 가중 q = 1 − age/120     (age: 측정 후 지난 분, 0~60으로 자름)
//   ④ 가중 평균 Σ(b·q·기온)/Σ(b·q), 대표 센서 = 무게 최대, 비중 % = 최대 나머지 방식으로 합 100
// 지금 방식(pickSource, src/lib/user/sensors.ts)은 고치지 않고 그대로 부른다 → 스위치를 끄면 원래 코드만 돈다.

import { round2 } from "@/lib/round";
import { kstDate, kstHour, toIsoUtc } from "@/lib/time";
import { freshnessOf, pickSource } from "@/lib/user/sensors";
import type { RecommendationSource, SensorWithLatest } from "@/lib/user/sensors";

// ───────── 상수 (명세 §1) ─────────

/** 행동 가중의 시간 창: 지금 시각의 '시' ±2 (양 끝 포함, 자정 넘김) */
export const WINDOW_HOURS = 2;
/** 수집 기록을 보는 기간: 오늘 포함 30일 (kst_day ≥ 오늘 − 29) */
export const LOOKBACK_DAYS = 30;
/** HISTORY 후보가 되려면 서로 다른 날 수가 이만큼 이상 */
export const HISTORY_MIN_DAYS = 2;
/** 시간대와 상관없이 수집한 날 a에 곱하는 값 */
export const ALL_DAYS_WEIGHT = 0.2;
/** q = 1 − age / AGE_DIVISOR_MIN (age는 0~60분으로 자르므로 q는 0.5~1.0) */
export const AGE_DIVISOR_MIN = 120;
/** age를 자르는 상한(분). FRESH 기준(측정 후 1시간)과 같다 */
const AGE_CAP_MIN = 60;

/** 시험 센서(S901 등). S9(9번)는 실제 센서라 아니다. 개인화 경로·A18·A3 자주 가는 곳에서 뺀다 */
export const TEST_SENSOR_ID = /^S9[0-9]{2}$/;

export const PERSONAL_MODEL = "personal-v1";

// ───────── 타입 ─────────

/** 수집 기록 한 칸: 서로 다른 (센서, 한국 날짜 YYYY-MM-DD, 한국 시각 '시' 0~23). fn_personal_visits의 slots를 풀어 만든다 */
export type Visit = { sensor_id: string; kst_day: string; kst_hour: number };

export type WeightingBasis = "FAVORITES" | "HISTORY";
export type WeightingFallback = "FAVORITES_STALE" | "HISTORY_STALE";
/** OFTEN_NOW(h ≥ 3) · SOMETIMES_NOW(h 1~2) · OTHER_TIMES(h = 0, a > 0) · SELECTED(기록 없음) */
export type ContributorReason = "OFTEN_NOW" | "SOMETIMES_NOW" | "OTHER_TIMES" | "SELECTED";

/** 응답에 싣는 센서별 기여. 수집 날 수 원값(h, a)은 내보내지 않는다(위치 노출) — 이유 등급만 */
export type Contributor = {
  sensor_id: string;
  name: string;
  temperature_c: number;
  weight_pct: number;
  reason: ContributorReason;
  age_min: number;
};

/** openapi Recommendation.source.weighting */
export type Weighting = {
  model: typeof PERSONAL_MODEL;
  basis: WeightingBasis;
  fallback: WeightingFallback | null;
  selected_count: number;
  used_count: number;
  contributors: Contributor[];
};

/** 개인화 경로의 source. 지금 방식 모양에 type PERSONAL과 weighting이 붙는다 */
export type PersonalSource = Omit<RecommendationSource, "type"> & {
  type: RecommendationSource["type"] | "PERSONAL";
  weighting: Weighting | null;
};

export type PersonalInputs = {
  /** users.favorite_sensor_ids (저장된 순서 그대로) */
  favorites: readonly string[];
  /** fn_personal_visits 결과 */
  visits: readonly Visit[];
};

/**
 * pickPersonalSource 결과
 *  - null: 후보 자체가 없다 → 호출부가 지금 방식, weighting null
 *  - source null: 후보는 있었지만 FRESH 값이 하나도 없다 → 호출부가 지금 방식 + 이 weighting(fallback 모양)
 */
export type PersonalPick = {
  source: Omit<PersonalSource, "weighting"> | null;
  weighting: Weighting;
};

// ───────── fn_personal_visits 결과 풀기 ─────────

/** slots 한 칸 'YYYY-MM-DD HH' (한국 날짜·시) */
const SLOT = /^(\d{4}-\d{2}-\d{2}) (\d{2})$/;

/**
 * fn_personal_visits 결과(센서마다 한 줄, slots = 'YYYY-MM-DD HH' 목록)를 Visit 목록으로 푼다.
 * 모양이 다른 줄·칸(시 0~23 밖 포함)은 버린다. 같은 칸이 두 번 와도 계산은 '날' 수라 결과가 같다.
 */
export function visitsFromSlots(rows: readonly { sensor_id?: unknown; slots?: unknown }[]): Visit[] {
  const out: Visit[] = [];
  for (const r of rows) {
    if (typeof r.sensor_id !== "string" || !Array.isArray(r.slots)) continue;
    for (const slot of r.slots) {
      const m = typeof slot === "string" ? SLOT.exec(slot) : null;
      if (m === null) continue;
      const hour = Number(m[2]);
      if (hour > 23) continue;
      out.push({ sensor_id: r.sensor_id, kst_day: m[1]!, kst_hour: hour });
    }
  }
  return out;
}

// ───────── 계산 ─────────

/** 센서 번호 순(S2가 S10보다 앞). src/lib/user/queries.ts sensorOrder와 같다 */
function sensorOrder(a: string, b: string): number {
  return Number(a.slice(1)) - Number(b.slice(1)) || a.localeCompare(b);
}

/** 두 '시'의 차이(자정 넘김: 23시와 1시는 2시간 차) */
function hourDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 24;
  return Math.min(d, 24 - d);
}

const DAY_MS = 24 * 60 * 60 * 1000;
function dayNumber(day: string): number {
  return Math.round(Date.parse(`${day}T00:00:00Z`) / DAY_MS);
}

/** 센서별 h(지금 ±2시간에 수집한 날 수)와 a(수집한 날 수). 기간 밖 기록은 버린다 */
function countDays(visits: readonly Visit[], now: Date): Map<string, { h: number; a: number }> {
  const today = dayNumber(kstDate(now));
  const hourNow = kstHour(now);
  const all = new Map<string, Set<string>>();
  const near = new Map<string, Set<string>>();
  for (const v of visits) {
    const d = dayNumber(v.kst_day);
    if (!Number.isFinite(d) || d > today || d < today - (LOOKBACK_DAYS - 1)) continue;
    if (!all.has(v.sensor_id)) all.set(v.sensor_id, new Set());
    all.get(v.sensor_id)!.add(v.kst_day);
    if (hourDistance(v.kst_hour, hourNow) <= WINDOW_HOURS) {
      if (!near.has(v.sensor_id)) near.set(v.sensor_id, new Set());
      near.get(v.sensor_id)!.add(v.kst_day);
    }
  }
  const out = new Map<string, { h: number; a: number }>();
  for (const [id, days] of all) out.set(id, { h: near.get(id)?.size ?? 0, a: days.size });
  return out;
}

function reasonOf(h: number, a: number): ContributorReason {
  if (h >= 3) return "OFTEN_NOW";
  if (h >= 1) return "SOMETIMES_NOW";
  if (a > 0) return "OTHER_TIMES";
  return "SELECTED";
}

/**
 * 최대 나머지 방식: 내림한 뒤 남은 몫을 나머지가 큰 순(같으면 앞 순서)으로 1씩 준다. 합은 정확히 100.
 * 비교는 정수로 한다(부동소수 오차로 동률이 깨지지 않게). 무게가 모두 정수면 그대로,
 * 아니면 1e-9 단위로 반올림한 정수로 바꿔 계산한다. pickPersonalSource는 정수 무게(weightUnits)를 넘긴다.
 */
export function largestRemainderPct(weights: readonly number[]): number[] {
  const units = weights.every(Number.isSafeInteger) ? weights : weights.map((w) => Math.round(w * 1e9));
  const total = units.reduce((s, w) => s + w, 0);
  if (units.length === 0 || total <= 0) return units.map(() => 0);
  const rem = units.map((w) => (w * 100) % total);
  const pct = units.map((w, i) => (w * 100 - rem[i]!) / total);
  let left = 100 - pct.reduce((s, p) => s + p, 0);
  const order = rem.map((r, i) => ({ i, r })).sort((x, y) => y.r - x.r || x.i - y.i);
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) pct[order[k]!.i]! += 1;
  return pct;
}

/** b의 정수 단위: 5b = 5 + 5h + a (ALL_DAYS_WEIGHT 0.2 = 1/5) */
const B_SCALE = Math.round(1 / ALL_DAYS_WEIGHT);
/** q의 정수 단위: AGE_DIVISOR_MIN(120분)을 ms로. q × Q_SCALE = Q_SCALE − age(ms, 0~60분) */
const Q_SCALE = AGE_DIVISOR_MIN * 60_000;

/**
 * 무게 b·q를 정수(5b × q × 7,200,000)로. 같은 무게는 정확히 같은 수가 되어 동률이 센서 번호 순으로 간다.
 * 예: b(h=2,a=2) = b(h=1,a=7) = 3.4 → 부동소수로는 3.4 vs 3.4000000000000004였다. 정수로는 둘 다 17.
 * 크기: 5b ≤ 5 + 5·30 + 30 = 185, q 단위 ≤ 7,200,000 → 13억대라 안전한 정수 범위(2^53) 안이다.
 */
function weightUnits(h: number, a: number, ageMs: number): number {
  const b5 = B_SCALE + B_SCALE * h + a;
  const qUnits = Q_SCALE - Math.min(AGE_CAP_MIN * 60_000, Math.max(0, ageMs));
  return b5 * qUnits;
}

/**
 * 개인화 기준 기온 (명세 §1). sensors는 activeSensorsWithLatest 결과(활성 센서, 보정한 기온, 번호 순)라
 * 여기 없는 센서 = 비활성·없는 센서로 보고 건너뛴다. 시험 센서(TEST_SENSOR_ID)도 뺀다.
 * 현재 위치는 쓰지 않는다.
 */
export function pickPersonalSource(args: {
  favorites: readonly string[];
  visits: readonly Visit[];
  sensors: readonly SensorWithLatest[];
  now: Date;
}): PersonalPick | null {
  const { favorites, visits, sensors, now } = args;
  const byId = new Map(sensors.filter((s) => !TEST_SENSOR_ID.test(s.id)).map((s) => [s.id, s]));
  const days = countDays(visits, now);

  // ① 후보: 고른 곳 중 쓸 수 있는 센서 → 없으면 수집 기록(서로 다른 2일 이상)
  let basis: WeightingBasis;
  let candidates = [...new Set(favorites)].filter((id) => byId.has(id));
  if (candidates.length > 0) {
    basis = "FAVORITES";
  } else {
    basis = "HISTORY";
    candidates = [...days].filter(([id, c]) => c.a >= HISTORY_MIN_DAYS && byId.has(id)).map(([id]) => id);
  }
  if (candidates.length === 0) return null;
  candidates.sort(sensorOrder);

  // ②③ 유효한 값(측정 후 1시간 이내)만 무게를 매긴다
  const rows = candidates.flatMap((id) => {
    const s = byId.get(id)!;
    if (s.latest === null || freshnessOf(s.latest.measured_at, now) !== "FRESH") return [];
    const { h, a } = days.get(id) ?? { h: 0, a: 0 };
    // b = 1 + h + 0.2a, q = 1 − age/120 를 정수 단위로 (weightUnits). 비율만 쓰므로 단위는 결과에 영향이 없다
    const ageMs = now.getTime() - new Date(s.latest.measured_at).getTime();
    const ageMin = Math.max(0, ageMs) / 60_000;
    return [{ s, latest: s.latest, w: weightUnits(h, a, ageMs), reason: reasonOf(h, a), ageMin }];
  });

  const base = { model: PERSONAL_MODEL, basis, selected_count: candidates.length } as const;
  if (rows.length === 0) {
    return {
      source: null,
      weighting: { ...base, fallback: basis === "FAVORITES" ? "FAVORITES_STALE" : "HISTORY_STALE", used_count: 0, contributors: [] },
    };
  }

  // ④ 무게 큰 순(같으면 센서 번호 순 — candidates가 이미 번호 순이고 sort는 안정적이다. w는 정수라 동률이 정확하다)
  rows.sort((x, y) => y.w - x.w);
  const totalW = rows.reduce((sum, r) => sum + r.w, 0);
  const temperature = round2(rows.reduce((sum, r) => sum + r.w * r.latest.temperature_c, 0) / totalW);
  const pct = largestRemainderPct(rows.map((r) => r.w));
  const top = rows[0]!;

  return {
    source: {
      type: "PERSONAL",
      sensor_id: top.s.id,
      name: top.s.name,
      distance_m: null,
      temperature_c: temperature,
      measured_at: toIsoUtc(top.latest.measured_at),
      source: top.latest.source,
    },
    weighting: {
      ...base,
      fallback: null,
      used_count: rows.length,
      contributors: rows.map((r, i) => ({
        sensor_id: r.s.id,
        name: r.s.name,
        temperature_c: r.latest.temperature_c,
        weight_pct: pct[i]!,
        reason: r.reason,
        age_min: Math.round(r.ageMin),
      })),
    },
  };
}

/**
 * A4 personal 경로 전체: 개인화 결과가 있으면 PERSONAL, 후보가 없으면 지금 방식 + weighting null,
 * 후보가 모두 오래됐으면 지금 방식 + fallback 모양 weighting.
 */
export function personalRecommendationSource(
  inputs: PersonalInputs,
  sensors: SensorWithLatest[],
  pos: { lat: number; lng: number } | null,
  now: Date,
): PersonalSource {
  const pick = pickPersonalSource({ favorites: inputs.favorites, visits: inputs.visits, sensors, now });
  if (pick === null) return { ...pickSource(sensors, pos, now), weighting: null };
  if (pick.source === null) return { ...pickSource(sensors, pos, now), weighting: pick.weighting };
  return { ...pick.source, weighting: pick.weighting };
}
