// B8 GET /v1/admin/request-rules — 요청 종류별 판단 기준 (FR-20)

import { requireAdmin } from "@/lib/admin";
import { db } from "@/lib/db";
import { handle, json } from "@/lib/errors";
import { unwrap } from "@/lib/admin2/query";
import { RULE_COLUMNS, toRequestRule, type RuleRow } from "@/lib/admin2/request-rules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async (req: Request) => {
  await requireAdmin(req);
  const rows = unwrap(await db().from("request_rules").select(RULE_COLUMNS).order("request_type"), "B8") as RuleRow[];
  return json(200, { rules: rows.map(toRequestRule) });
});
