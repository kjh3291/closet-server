// B7 GET /v1/admin/stats?from&to — 한국 날짜별 수집·참여자·피드백·쿠폰 통계 (FR-18)
// 테스트 계정(users.is_test = true)은 뺀다. 범위 안의 날짜는 값이 없어도 0으로 채운다. 최대 62일.

import { requireAdmin } from "@/lib/admin";
import { db } from "@/lib/db";
import { ApiError, handle, json } from "@/lib/errors";
import { parseQuery, statsQuery } from "@/lib/validate";
import { fetchAll } from "@/lib/admin2/query";
import { buildDailyStats, dateRange, kstDayBoundsUtc, MAX_STATS_DAYS } from "@/lib/admin2/stats";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async (req: Request) => {
  await requireAdmin(req);
  const { from, to } = parseQuery(req, statsQuery);
  if (dateRange(from, to).length > MAX_STATS_DAYS) {
    throw new ApiError("INVALID_FIELD", `기간은 최대 ${MAX_STATS_DAYS}일입니다`);
  }
  const supabase = db();
  const bounds = kstDayBoundsUtc(from, to);

  const [testUsers, collections, feedback, coupons] = await Promise.all([
    fetchAll<{ id: string }>(
      (a, b) => supabase.from("users").select("id").eq("is_test", true).order("id").range(a, b),
      "B7 users",
    ),
    fetchAll<{ id: string; user_id: string; kst_day: string }>(
      (a, b) =>
        supabase.from("collections").select("id, user_id, kst_day").gte("kst_day", from).lte("kst_day", to).order("id").range(a, b),
      "B7 collections",
    ),
    fetchAll<{ id: string; user_id: string; kst_day: string; band: string; feel: string }>(
      (a, b) =>
        supabase.from("feedback").select("id, user_id, kst_day, band, feel").gte("kst_day", from).lte("kst_day", to).order("id").range(a, b),
      "B7 feedback",
    ),
    // coupons에는 kst_day가 없어 created_at을 한국 날짜 경계(UTC)로 자른다
    fetchAll<{ id: string; user_id: string; created_at: string }>(
      (a, b) =>
        supabase.from("coupons").select("id, user_id, created_at").gte("created_at", bounds.gte).lt("created_at", bounds.lt).order("id").range(a, b),
      "B7 coupons",
    ),
  ]);

  return json(200, {
    daily: buildDailyStats({
      from,
      to,
      testUserIds: new Set(testUsers.map((u) => u.id)),
      collections,
      feedback,
      coupons,
    }),
  });
});
