// B7 날짜별 통계 계산 (DB에서 읽은 행 → openapi DailyStat[]). DB를 부르지 않는 순수 함수라 따로 시험한다.
// 날짜는 모두 한국 날짜(kst_day). 테스트 계정(users.is_test = true)의 행은 세지 않는다.

const DAY_MS = 24 * 60 * 60 * 1000;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** 한 번에 볼 수 있는 최대 일수(from·to 포함) */
export const MAX_STATS_DAYS = 62;

type Feel = "COLD" | "OK" | "HOT";

export type DailyStat = {
  date: string;
  collections: number;
  active_users: number;
  feedback: Record<string, { COLD: number; OK: number; HOT: number }>;
  coupons_issued: number;
};

/** "YYYY-MM-DD" 두 개 사이의 날짜 목록(양 끝 포함) */
export function dateRange(from: string, to: string): string[] {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  const out: string[] = [];
  for (let t = start; t <= end; t += DAY_MS) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

/** 한국 날짜 from 0시 ~ to 다음 날 0시를 UTC ISO로 (created_at 범위 조회용, 끝은 미포함) */
export function kstDayBoundsUtc(from: string, to: string): { gte: string; lt: string } {
  const gte = Date.parse(`${from}T00:00:00Z`) - KST_OFFSET_MS;
  const lt = Date.parse(`${to}T00:00:00Z`) + DAY_MS - KST_OFFSET_MS;
  return { gte: new Date(gte).toISOString(), lt: new Date(lt).toISOString() };
}

function kstDayOf(iso: string): string {
  return new Date(new Date(iso).getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
}

export type StatsInput = {
  from: string;
  to: string;
  testUserIds: ReadonlySet<string>;
  collections: readonly { user_id: string; kst_day: string }[];
  feedback: readonly { user_id: string; kst_day: string; band: string; feel: string }[];
  coupons: readonly { user_id: string; created_at: string }[];
};

/** 범위 안의 모든 날짜를 0으로 채운 뒤 센다. feedback은 그날 들어온 구간만 키로 넣는다 */
export function buildDailyStats(input: StatsInput): DailyStat[] {
  const days = new Map<string, { collections: number; users: Set<string>; feedback: DailyStat["feedback"]; coupons: number }>();
  for (const d of dateRange(input.from, input.to)) {
    days.set(d, { collections: 0, users: new Set(), feedback: {}, coupons: 0 });
  }
  const real = (userId: string) => !input.testUserIds.has(userId);

  for (const c of input.collections) {
    const day = days.get(c.kst_day);
    if (!day || !real(c.user_id)) continue;
    day.collections += 1;
    day.users.add(c.user_id);
  }
  for (const f of input.feedback) {
    const day = days.get(f.kst_day);
    if (!day || !real(f.user_id)) continue;
    if (f.feel !== "COLD" && f.feel !== "OK" && f.feel !== "HOT") continue;
    const band = (day.feedback[f.band] ??= { COLD: 0, OK: 0, HOT: 0 });
    band[f.feel as Feel] += 1;
  }
  for (const c of input.coupons) {
    const day = days.get(kstDayOf(c.created_at));
    if (!day || !real(c.user_id)) continue;
    day.coupons += 1;
  }

  return [...days.entries()].map(([date, d]) => ({
    date,
    collections: d.collections,
    active_users: d.users.size,
    // 구간 순서(B1→B6)로 키를 넣는다
    feedback: Object.fromEntries(Object.entries(d.feedback).sort(([a], [b]) => a.localeCompare(b))),
    coupons_issued: d.coupons,
  }));
}
