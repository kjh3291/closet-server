// A18 PUT /v1/me/places — 자주 가는 곳 저장 (개인화 추천 A4 personal의 후보, 명세 v2.1 §4)
// {favorite_sensor_ids: ["S15", "S4"]}: 통째로 바꾼다 / []: 해제
// 순서: 토큰(401) → 본문 검사(400: 형식·중복·64개 초과) → 센서 확인(404 UNKNOWN_SENSOR: 없음·비활성·시험 센서) → 저장

import { requireUser } from "@/lib/auth";
import { ApiError, handle, json } from "@/lib/errors";
import { activeSensorIdsAmong, updateFavoriteSensors } from "@/lib/user/queries";
import { parseBody, placesBody } from "@/lib/validate";
import { TEST_SENSOR_ID } from "@/recommend/personal";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const PUT = handle(async (req: Request) => {
  const user = await requireUser(req);
  const { favorite_sensor_ids: ids } = await parseBody(req, placesBody);
  if (ids.some((id) => TEST_SENSOR_ID.test(id))) throw new ApiError("UNKNOWN_SENSOR");
  const found = await activeSensorIdsAmong(ids);
  if (ids.some((id) => !found.has(id))) throw new ApiError("UNKNOWN_SENSOR");
  await updateFavoriteSensors(user.id, ids);
  return json(200, { favorite_sensor_ids: ids });
});
