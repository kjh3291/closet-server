// A9 PUT /v1/closet/wearing — 칸별 착용 저장. item_id가 null이면 그 칸을 비운다.

import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { ApiError, handle, json } from "@/lib/errors";
import { must, readWearing } from "@/lib/user2/query";
import { parseBody, wearingBody } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const PUT = handle(async (req: Request) => {
  const user = await requireUser(req);
  const body = await parseBody(req, wearingBody);
  const supabase = db();

  if (body.item_id === null) {
    // 벗기 = 행 삭제 (없으면 아무 일도 없다)
    must(
      await supabase.from("wearing").delete().eq("user_id", user.id).eq("slot", body.slot),
      "A9 wearing delete",
      null,
    );
  } else {
    // 가진 옷인가 → 아니면 403
    const owned = must(
      await supabase
        .from("closet_items")
        .select("item_id")
        .eq("user_id", user.id)
        .eq("item_id", body.item_id)
        .maybeSingle(),
      "A9 closet_items",
      null,
    );
    if (owned === null) throw new ApiError("FORBIDDEN", "가지고 있지 않은 의복이에요");

    // 그 칸에 맞는 옷인가 → 아니면 400 (DB 외래 키도 막지만 500이 되지 않도록 먼저 본다)
    const cloth = must(
      await supabase.from("clothes").select("slot").eq("id", body.item_id).maybeSingle<{ slot: string }>(),
      "A9 clothes",
      null,
    );
    if (cloth === null || cloth.slot !== body.slot) {
      throw new ApiError("INVALID_FIELD", "slot에 맞지 않는 의복입니다");
    }

    must(
      await supabase
        .from("wearing")
        .upsert({ user_id: user.id, slot: body.slot, item_id: body.item_id }, { onConflict: "user_id,slot" }),
      "A9 wearing upsert",
      null,
    );
  }

  return json(200, { wearing: await readWearing(supabase, user.id) });
});
