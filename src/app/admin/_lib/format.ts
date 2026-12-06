// 화면 표시용 변환. 브라우저·서버 어디서나 쓰는 순수 함수만 둔다(단위 테스트 대상).

import type { DailyStat, DataFrom, FeedbackKind, PointReason, RequestStatus, RequestType, SensorFreshness } from "./types";

const TIME_ZONE = "Asia/Seoul";

/** 값이 없을 때 표 칸에 보여 줄 기호 */
export const EMPTY = "—";

export const FRESHNESS_LABEL: Record<SensorFreshness, string> = {
  FRESH: "최신",
  STALE: "오래됨",
  NO_DATA: "없음",
};

export const SOURCE_LABEL: Record<DataFrom, string> = {
  LAB: "연구실",
  APP: "앱 수집",
};

export const REQUEST_TYPE_LABEL: Record<RequestType, string> = {
  COLD_SENSITIVE: "추위를 많이 탐",
  HOT_SENSITIVE: "더위를 많이 탐",
};

export const REQUEST_STATUS_LABEL: Record<RequestStatus, string> = {
  AUTO_APPLIED: "자동 반영",
  PENDING: "검토 대기",
  APPROVED: "승인",
  REJECTED: "거절",
};

export const POINT_REASON_LABEL: Record<PointReason, string> = {
  COLLECT: "수집",
  FEEDBACK: "피드백",
  REDEEM: "쿠폰 교환",
  ADMIN: "운영자 지급",
};

export const FEEDBACK_KINDS: FeedbackKind[] = ["COLD", "OK", "HOT"];

/** 보정 폭 선택지 (명세 RequestOffset: -1.0~1.0, 0.5 단위) */
export const OFFSET_CHOICES = [-1, -0.5, 0, 0.5, 1] as const;

/** ISO 시각 → 한국 시간 "MM-DD HH:mm". 없거나 잘못된 값이면 EMPTY */
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return EMPTY;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return EMPTY;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE,
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`;
}

/** ISO 시각 → 한국 날짜 "YYYY-MM-DD" */
export function toKstDate(iso: string | Date): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  // en-CA 형식이 YYYY-MM-DD
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(d);
}

/** 오늘 한국 날짜 "YYYY-MM-DD" */
export function todayKst(now: Date = new Date()): string {
  return toKstDate(now);
}

/** "YYYY-MM-DD"에 days일을 더한다(음수면 뺀다) */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** 기온 → "3.1℃". 소수 첫째 자리까지 */
export function formatTemp(c: number | null | undefined): string {
  if (c === null || c === undefined) return EMPTY;
  return `${c.toFixed(1)}℃`;
}

/** 보정값 → "+0.5℃" / "−0.5℃" / "0℃" */
export function formatOffset(c: number): string {
  if (c === 0) return "0℃";
  const sign = c > 0 ? "+" : "−";
  return `${sign}${Math.abs(c).toFixed(1)}℃`;
}

/** 포인트 증감 → "+100P" / "−1,000P" */
export function formatPointDelta(amount: number): string {
  const sign = amount > 0 ? "+" : amount < 0 ? "−" : "";
  return `${sign}${Math.abs(amount).toLocaleString("ko-KR")}P`;
}

/** 포인트 잔액 → "1,350P" */
export function formatPoints(amount: number): string {
  return `${amount.toLocaleString("ko-KR")}P`;
}

/** uuid 앞 8자리. 표에서 사용자를 구분하는 용도 */
export function shortId(id: string): string {
  return id.slice(0, 8);
}

/**
 * 수정 창에서 바뀐 항목만 골라 PATCH 본문을 만든다(명세: "바꿀 항목만 보낸다").
 * 바뀐 것이 없으면 빈 객체.
 */
export function changedFields<T extends object, K extends keyof T>(original: T, draft: T, keys: readonly K[]): Partial<Pick<T, K>> {
  const out: Partial<Pick<T, K>> = {};
  for (const key of keys) {
    if (!Object.is(original[key], draft[key])) out[key] = draft[key];
  }
  return out;
}

/** 일별 통계의 구간별 피드백을 COLD/OK/HOT 합계로 */
export function sumFeedback(feedback: DailyStat["feedback"]): Record<FeedbackKind, number> {
  const total: Record<FeedbackKind, number> = { COLD: 0, OK: 0, HOT: 0 };
  for (const band of Object.values(feedback)) {
    for (const kind of FEEDBACK_KINDS) total[kind] += band[kind] ?? 0;
  }
  return total;
}

/** 기간 전체의 구간별 피드백 분포. 구간 이름 순으로 정렬 */
export function feedbackByBand(daily: DailyStat[]): { band: string; counts: Record<FeedbackKind, number> }[] {
  const map = new Map<string, Record<FeedbackKind, number>>();
  for (const day of daily) {
    for (const [band, counts] of Object.entries(day.feedback)) {
      const acc = map.get(band) ?? { COLD: 0, OK: 0, HOT: 0 };
      for (const kind of FEEDBACK_KINDS) acc[kind] += counts[kind] ?? 0;
      map.set(band, acc);
    }
  }
  return [...map.entries()]
    .sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }))
    .map(([band, counts]) => ({ band, counts }));
}

/** 숫자 입력 칸 문자열 → 정수. 비었거나 정수가 아니면 null */
export function parseIntField(value: string): number | null {
  const trimmed = value.trim();
  if (!/^-?\d+$/.test(trimmed)) return null;
  return Number(trimmed);
}
