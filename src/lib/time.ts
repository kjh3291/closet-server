// 시간 도우미. 저장·응답은 UTC, 하루·주 단위는 한국 시간(UTC+9, 서머타임 없음) 기준.

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** ISO 8601 UTC, 초 단위까지: "YYYY-MM-DDTHH:MM:SSZ" (밀리초는 버린다) */
export function toIsoUtc(t: Date | string | number): string {
  const d = t instanceof Date ? t : new Date(t);
  if (Number.isNaN(d.getTime())) throw new RangeError(`시각 형식이 아닙니다: ${String(t)}`);
  return d.toISOString().slice(0, 19) + "Z";
}

/** 그 순간의 한국 날짜 "YYYY-MM-DD" (DB kst_day와 같다) */
export function kstDate(now: Date = new Date()): string {
  return new Date(now.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
}

/** 그 순간이 속한 주의 한국 시간 월요일 0시를 UTC ISO로 (예: 월 00:00 KST = 일 15:00Z) */
export function kstWeekStartUtc(now: Date = new Date()): string {
  const k = new Date(now.getTime() + KST_OFFSET_MS); // UTC 필드 = 한국 시각
  const daysSinceMonday = (k.getUTCDay() + 6) % 7;
  const mondayKstMidnight = Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate()) - daysSinceMonday * DAY_MS;
  return toIsoUtc(mondayKstMidnight - KST_OFFSET_MS);
}

/** 그 순간의 한국 시각 '시' 0~23 (DB extract(hour from created_at at time zone 'Asia/Seoul')와 같다) */
export function kstHour(now: Date = new Date()): number {
  return new Date(now.getTime() + KST_OFFSET_MS).getUTCHours();
}
