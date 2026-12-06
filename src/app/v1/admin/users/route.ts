// B2 GET /v1/admin/users?include_test=false — 사용자별 수집 수·포인트 잔액 (FR-16)
// 사용자마다 따로 묻지 않고(N+1 금지) 사용자·수집을 한 번씩 읽고, 잔액은 DB 함수 fn_point_balances가 합친다.

import { requireAdmin } from "@/lib/admin";
import { db } from "@/lib/db";
import { handle, json } from "@/lib/errors";
import { toIsoUtc } from "@/lib/time";
import { adminUsersQuery, parseQuery } from "@/lib/validate";
import { fetchAll } from "@/lib/admin2/query";
import { pointBalances } from "@/lib/points";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type UserRow = { id: string; student_id: string | null; is_test: boolean; created_at: string };

export const GET = handle(async (req: Request) => {
  await requireAdmin(req);
  const { include_test } = parseQuery(req, adminUsersQuery);
  const supabase = db();

  const [users, collections, balances] = await Promise.all([
    fetchAll<UserRow>((from, to) => {
      let q = supabase.from("users").select("id, student_id, is_test, created_at");
      if (!include_test) q = q.eq("is_test", false);
      return q.order("created_at").order("id").range(from, to);
    }, "B2 users"),
    fetchAll<{ id: string; user_id: string }>(
      (from, to) => supabase.from("collections").select("id, user_id").order("id").range(from, to),
      "B2 collections",
    ),
    pointBalances(supabase, null),
  ]);

  const collectionCount = new Map<string, number>();
  for (const c of collections) collectionCount.set(c.user_id, (collectionCount.get(c.user_id) ?? 0) + 1);

  return json(200, {
    users: users.map((u) => ({
      user_id: u.id,
      student_id: u.student_id,
      collections: collectionCount.get(u.id) ?? 0,
      balance: balances.get(u.id)?.balance ?? 0,
      is_test: u.is_test,
      created_at: toIsoUtc(u.created_at),
    })),
  });
});
