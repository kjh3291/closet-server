// B6 PATCH /v1/admin/rewards/{id} — 품목 수정. 보낸 항목만 바꾼다 (FR-17)

import { requireAdmin } from "@/lib/admin";
import { db } from "@/lib/db";
import { ApiError, handle, json } from "@/lib/errors";
import { parse, parseBody, rewardIdPath, rewardPatchBody } from "@/lib/validate";
import { checkError } from "@/lib/admin2/query";
import { issuedCountOf, REWARD_COLUMNS, toAdminReward, type RewardRow } from "@/lib/admin2/rewards";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const PATCH = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  await requireAdmin(req);
  const { id } = parse(rewardIdPath, await ctx.params);
  const body = await parseBody(req, rewardPatchBody);

  // 보내지 않은 항목(undefined)은 빼고 넘긴다 → 그 열은 그대로 남는다
  const patch = Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined));

  const supabase = db();
  const res = await supabase.from("rewards").update(patch).eq("id", id).select(REWARD_COLUMNS).maybeSingle();
  checkError(res, "B6 rewards update");
  if (res.data === null) throw new ApiError("NOT_FOUND", "없는 품목입니다");

  return json(200, toAdminReward(res.data as RewardRow, await issuedCountOf(supabase, id)));
});
