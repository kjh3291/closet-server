// A11 GET /v1/rewards — 판매 중(active)인 쿠폰 품목만.

import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { handle, json } from "@/lib/errors";
import { must, num } from "@/lib/user2/query";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RewardRow = { id: number | string; name: string; cost: number | string; stock: number | string; valid_days: number | string };

export const GET = handle(async (req: Request) => {
  await requireUser(req);
  const rows = must(
    await db()
      .from("rewards")
      .select("id, name, cost, stock, valid_days")
      .eq("active", true)
      .order("id", { ascending: true }),
    "A11 rewards",
    [] as RewardRow[],
  );
  return json(200, {
    rewards: rows.map((r) => ({
      id: num(r.id),
      name: r.name,
      cost: num(r.cost),
      stock: num(r.stock),
      valid_days: num(r.valid_days),
    })),
  });
});
