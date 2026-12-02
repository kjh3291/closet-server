// A8 GET /v1/closet — 가진 의복, 칸별 착용 상태, 다음 수집 보상(5·10·20회).

import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { handle, json } from "@/lib/errors";
import { nextMilestone } from "@/lib/user2/closet";
import { must, num, readWearing } from "@/lib/user2/query";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type ClosetRow = { item_id: string; source: string; acquired_at: string };
type ClothRow = { id: string; name: string; slot: string; style: string; milestone: number | string | null };

export const GET = handle(async (req: Request) => {
  const user = await requireUser(req);
  const supabase = db();

  const owned = must(
    await supabase
      .from("closet_items")
      .select("item_id, source, acquired_at")
      .eq("user_id", user.id)
      .order("acquired_at", { ascending: true }),
    "A8 closet_items",
    [] as ClosetRow[],
  );

  // 보유 의복 정보 + 보상 의복(milestone 있음)을 한 번에 가져온다
  const ownedIds = owned.map((o) => o.item_id);
  const clothesRes = must(
    await supabase.from("clothes").select("id, name, slot, style, milestone"),
    "A8 clothes",
    [] as ClothRow[],
  );
  const clothById = new Map(clothesRes.map((c) => [c.id, c]));

  // 수집 횟수는 포인트를 받지 못한 수집(0P)까지 모두 센다
  const countRes = await supabase
    .from("collections")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id);
  must(countRes, "A8 collections", null);
  const count = countRes.count ?? 0;

  const items = owned.flatMap((o) => {
    const c = clothById.get(o.item_id);
    if (c === undefined) return []; // 외래 키가 있어 없을 수 없지만, 있으면 빼고 보낸다
    return [{ item_id: o.item_id, name: c.name, slot: c.slot, style: c.style, source: o.source }];
  });

  const ownedSet = new Set(ownedIds);
  const milestoneClothes = clothesRes.filter((c) => c.milestone !== null);
  const milestones = milestoneClothes.map((c) => num(c.milestone));
  const ownedMilestones = new Set(milestoneClothes.filter((c) => ownedSet.has(c.id)).map((c) => num(c.milestone)));

  return json(200, {
    items,
    wearing: await readWearing(supabase, user.id),
    next_milestone: nextMilestone(count, milestones, ownedMilestones),
  });
});
