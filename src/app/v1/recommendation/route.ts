// A4 GET /v1/recommendation?lat&lng — 체감 기온과 옷 추천 (openapi getRecommendation, 설계 3.5)
// 기준 기온: 300m 안 가장 가까운 FRESH 센서(NEAREST) → FRESH 센서 중앙값(CAMPUS_MEDIAN) → NONE
// 체감 기온·구간은 src/lib/feel.ts, 옷 고르기는 src/lib/user/outfit-temp.ts (둘 다 recommend 모듈로 바뀔 임시 구현)

import { requireUser } from "@/lib/auth";
import { handle, json } from "@/lib/errors";
import { bandOf, bmiOffset, feelTemp } from "@/lib/feel";
import { NO_DATA_MESSAGE, bandMessage, selectOutfit } from "@/lib/user/outfit-temp";
import { activeSensorsWithLatest, allClothes, ownedItemIds } from "@/lib/user/queries";
import { pickSource } from "@/lib/user/sensors";
import { parseQuery, recommendationQuery } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async (req: Request) => {
  const user = await requireUser(req);
  const q = parseQuery(req, recommendationQuery);
  const pos = q.lat !== undefined && q.lng !== undefined ? { lat: q.lat, lng: q.lng } : null;

  const source = pickSource(await activeSensorsWithLatest(), pos, new Date());

  if (source.temperature_c === null) {
    // NONE: 보정 내역은 보여 주되 체감 기온·구간·옷은 null (앱은 피드백 버튼을 끈다)
    return json(200, {
      source,
      adjustments: {
        bmi_c: bmiOffset(user.bmi_band),
        feedback_c: user.feedback_offset_c,
        request_c: user.request_offset_c,
      },
      feel_temp_c: null,
      band: null,
      outfit: null,
      message: NO_DATA_MESSAGE,
    });
  }

  const feel = feelTemp({
    temperatureC: source.temperature_c,
    bmiBand: user.bmi_band,
    feedbackOffsetC: user.feedback_offset_c,
    requestOffsetC: user.request_offset_c,
  });
  const band = bandOf(feel.feel_temp_c);
  const [clothes, owned] = await Promise.all([allClothes(), ownedItemIds(user.id)]);

  return json(200, {
    source,
    adjustments: feel.adjustments,
    feel_temp_c: feel.feel_temp_c,
    band,
    outfit: selectOutfit(band, user.styles, clothes, owned),
    message: bandMessage(band),
  });
});
