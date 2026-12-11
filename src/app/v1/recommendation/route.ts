// A4 GET /v1/recommendation?lat&lng — 체감 기온과 옷 추천 (openapi getRecommendation, 설계 3.5)
// 기준 기온: 300m 안 가장 가까운 FRESH 센서(NEAREST) → FRESH 센서 중앙값(CAMPUS_MEDIAN) → NONE
// 체감 기온·구간·옷 고르기·안내 문구는 src/recommend. 기준 센서 고르기와 owned 표시는 여기서 한다.
// 스위치 RECOMMENDATION_MODEL (명세 v2.1 §2·§6):
//   nearest(기본, 없거나 이상한 값) → 원래 pickSource만. 자주 가는 곳·수집 기록을 읽지 않고 응답에 weighting이 없다
//   personal → 자주 가는 곳·수집 기록을 센서 조회와 동시에 읽어 개인화 가중 모델(src/recommend/personal.ts).
//              읽기·계산이 실패하면 잡아서 원래 pickSource 결과로 (weighting 없음)

import { requireUser } from "@/lib/auth";
import { handle, json } from "@/lib/errors";
import { recommendationModel } from "@/lib/env";
import { activeSensorsWithLatest, allClothes, favoriteSensorIds, ownedItemIds, personalVisits } from "@/lib/user/queries";
import { pickSource } from "@/lib/user/sensors";
import type { RecommendationSource } from "@/lib/user/sensors";
import { parseQuery, recommendationQuery } from "@/lib/validate";
import { NO_DATA_MESSAGE, bandOf, bmiOffset, feelTemp, recommend } from "@/recommend";
import { personalRecommendationSource } from "@/recommend/personal";
import type { PersonalInputs, PersonalSource } from "@/recommend/personal";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** personal 경로: 개인화 입력 읽기는 센서 조회와 동시에. 입력 읽기·계산이 실패하면 원래 pickSource */
async function personalSource(
  userId: string,
  pos: { lat: number; lng: number } | null,
  now: Date,
): Promise<RecommendationSource | PersonalSource> {
  const [sensors, inputs] = await Promise.all([
    activeSensorsWithLatest(),
    Promise.all([favoriteSensorIds(userId), personalVisits(userId)]).then(
      ([favorites, visits]): PersonalInputs | null => ({ favorites, visits }),
      (e: unknown) => {
        console.error("[A4] 개인화 입력 읽기 실패 → 원래 방식", e instanceof Error ? e.message : e);
        return null;
      },
    ),
  ]);
  if (inputs === null) return pickSource(sensors, pos, now);
  try {
    return personalRecommendationSource(inputs, sensors, pos, now);
  } catch (e) {
    console.error("[A4] 개인화 계산 실패 → 원래 방식", e instanceof Error ? e.message : e);
    return pickSource(sensors, pos, now);
  }
}

export const GET = handle(async (req: Request) => {
  const user = await requireUser(req);
  const q = parseQuery(req, recommendationQuery);
  const pos = q.lat !== undefined && q.lng !== undefined ? { lat: q.lat, lng: q.lng } : null;

  const now = new Date();

  const source =
    recommendationModel() === "personal"
      ? await personalSource(user.id, pos, now)
      : pickSource(await activeSensorsWithLatest(), pos, now);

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
  const band = bandOf(feel.feelTempC);
  const [clothes, owned] = await Promise.all([allClothes(), ownedItemIds(user.id)]);
  const { outfit, message } = recommend({ band, styles: user.styles, clothes });

  return json(200, {
    source,
    adjustments: feel.adjustments,
    feel_temp_c: feel.feelTempC,
    band,
    // owned는 옷장 보유 표시일 뿐 고르는 데 쓰지 않는다. 빈 칸(item_id null)은 false
    outfit: outfit.map((o) => ({ ...o, owned: o.item_id !== null && owned.has(o.item_id) })),
    message,
  });
});
