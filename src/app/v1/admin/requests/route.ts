// B10 GET /v1/admin/requests?status=PENDING — 검토 대기 맞춤 요청 목록, 오래된 것부터 (FR-20)

import { requireAdmin } from "@/lib/admin";
import { db } from "@/lib/db";
import { handle, json } from "@/lib/errors";
import { toIsoUtc } from "@/lib/time";
import { adminRequestsQuery, parseQuery } from "@/lib/validate";
import { fetchAll, num } from "@/lib/admin2/query";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Row = {
  id: number | string;
  user_id: string;
  request_type: "COLD_SENSITIVE" | "HOT_SENSITIVE";
  message: string | null;
  status: string;
  created_at: string;
};

export const GET = handle(async (req: Request) => {
  await requireAdmin(req);
  const { status } = parseQuery(req, adminRequestsQuery);
  const supabase = db();
  const rows = await fetchAll<Row>(
    (from, to) =>
      supabase
        .from("user_requests")
        .select("id, user_id, request_type, message, status, created_at")
        .eq("status", status)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    "B10 user_requests",
  );
  return json(200, {
    items: rows.map((r) => ({
      id: num(r.id),
      user_id: r.user_id,
      request_type: r.request_type,
      message: r.message,
      status: r.status,
      created_at: toIsoUtc(r.created_at),
    })),
  });
});
