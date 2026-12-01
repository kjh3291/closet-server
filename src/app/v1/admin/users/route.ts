// B2 GET /v1/admin/users?include_test=false — 사용자별 수집 수·포인트 잔액 (FR-16)
// 사용자마다 따로 묻지 않고(N+1 금지) 세 표를 한 번씩 읽어 서버에서 합친다.

import { requireAdmin } from "@/lib/admin";
import { db } from "@/lib/db";
import { handle, json } from "@/lib/errors";
import { toIsoUtc } from "@/lib/time";
import { adminUsersQuery, parseQuery } from "@/lib/validate";
import { fetchAll, num } from "@/lib/admin2/query";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type UserRow = { id: string; is_test: boolean; created_at: string };

export const GET = handle(async (req: Request) => {
  await requireAdmin(req);
  const { include_test } = parseQuery(req, adminUsersQuery);
  const supabase = db();

  const [users, collections, ledger] = await Promise.all([
    fetchAll<UserRow>((from, to) => {
      let q = supabase.from("users").select("id, is_test, created_at");
      if (!include_test) q = q.eq("is_test", false);
      return q.order("created_at").order("id").range(from, to);
    }, "B2 users"),
    fetchAll<{ id: string; user_id: string }>(
      (from, to) => supabase.from("collections").select("id, user_id").order("id").range(from, to),
      "B2 collections",
    ),
    fetchAll<{ id: number; user_id: string; amount: number | string }>(
      (from, to) => supabase.from("point_ledger").select("id, user_id, amount").order("id").range(from, to),
      "B2 point_ledger",
    ),
  ]);

  const collectionCount = new Map<string, number>();
  for (const c of collections) collectionCount.set(c.user_id, (collectionCount.get(c.user_id) ?? 0) + 1);
  const balance = new Map<string, number>();
  for (const p of ledger) balance.set(p.user_id, (balance.get(p.user_id) ?? 0) + num(p.amount));

  return json(200, {
    users: users.map((u) => ({
      user_id: u.id,
      collections: collectionCount.get(u.id) ?? 0,
      balance: balance.get(u.id) ?? 0,
      is_test: u.is_test,
      created_at: toIsoUtc(u.created_at),
    })),
  });
});
