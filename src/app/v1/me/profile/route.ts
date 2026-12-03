// A2 PUT /v1/me/profile — BMI 구간과 선호 스타일 저장 (openapi updateProfile)
// 순서: 토큰(401) → 본문 검사(400) → 저장

import { requireUser } from "@/lib/auth";
import { handle, json } from "@/lib/errors";
import { bmiOffset } from "@/recommend";
import { updateProfile } from "@/lib/user/queries";
import { parseBody, profileBody } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const PUT = handle(async (req: Request) => {
  const user = await requireUser(req);
  const { bmi_band, styles } = await parseBody(req, profileBody);
  await updateProfile(user.id, bmi_band, styles);
  return json(200, { bmi_band, styles, bmi_offset_c: bmiOffset(bmi_band) });
});
