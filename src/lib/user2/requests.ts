// A15 종류별 이번 주 남은 요청 횟수. fn_request의 한도 판단과 같은 기준으로 센다.

export type RequestRow = {
  id: number | string;
  request_type: string;
  status: "AUTO_APPLIED" | "PENDING" | "APPROVED" | "REJECTED";
  reason_code: string;
  created_at: string;
};

/** 횟수에 들어가는 상태 (거절된 요청은 세지 않는다) */
const COUNTED = new Set(["AUTO_APPLIED", "PENDING", "APPROVED"]);

/** max(0, 주간 한도 - 이번 주(한국 월요일 0시부터) 이 종류로 보낸 요청 수) */
export function remainingThisWeek(
  weeklyLimit: number,
  rows: RequestRow[],
  requestType: string,
  weekStartUtc: string,
): number {
  const start = new Date(weekStartUtc).getTime();
  const used = rows.filter(
    (r) => r.request_type === requestType && COUNTED.has(r.status) && new Date(r.created_at).getTime() >= start,
  ).length;
  return Math.max(0, weeklyLimit - used);
}
