// A14 POST /v1/requests — 맞춤 요청 전송 (판단·기록은 DB 함수 fn_request)
// A15 GET  /v1/requests — 내 요청 목록과 종류별 이번 주 남은 횟수

import { requireUser } from "@/lib/auth";
import { callFn, db } from "@/lib/db";
import { handle, json } from "@/lib/errors";
import { must, num } from "@/lib/user2/query";
import { remainingThisWeek, type RequestRow } from "@/lib/user2/requests";
import { kstWeekStartUtc, toIsoUtc } from "@/lib/time";
import { parseBody, requestBody } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handle(async (req: Request) => {
  const user = await requireUser(req);
  const body = await parseBody(req, requestBody);
  const r = await callFn("fn_request", {
    p_user_id: user.id,
    p_request_id: body.request_id,
    p_request_type: body.request_type,
    p_message: body.message ?? null,
  });
  return json(r.status, r.body);
});

type RuleRow = {
  request_type: string;
  enabled: boolean;
  weekly_limit: number | string;
  guide_text: string;
};

export const GET = handle(async (req: Request) => {
  const user = await requireUser(req);
  const supabase = db();

  const [rules, rows] = await Promise.all([
    supabase
      .from("request_rules")
      .select("request_type, enabled, weekly_limit, guide_text")
      .order("request_type", { ascending: true })
      .then((res) => must(res, "A15 request_rules", [] as RuleRow[])),
    supabase
      .from("user_requests")
      .select("id, request_type, status, reason_code, created_at")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .then((res) => must(res, "A15 user_requests", [] as RequestRow[])),
  ]);

  // 최신순 전체 목록이므로 이번 주 요청은 모두 들어 있다. 여기서 종류별로 센다
  const weekStart = kstWeekStartUtc();

  return json(200, {
    request_offset_c: user.request_offset_c,
    quota: rules.map((rule) => {
      const limit = num(rule.weekly_limit);
      return {
        request_type: rule.request_type,
        enabled: rule.enabled,
        weekly_limit: limit,
        remaining_this_week: remainingThisWeek(limit, rows, rule.request_type, weekStart),
        guide_text: rule.guide_text,
      };
    }),
    items: rows.map((r) => ({
      id: num(r.id),
      request_type: r.request_type,
      status: r.status,
      reason_code: r.reason_code,
      created_at: toIsoUtc(r.created_at),
    })),
  });
});
