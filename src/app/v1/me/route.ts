// A3 GET /v1/me — 내 설정, 보정값, 포인트 잔액, 오늘 수집 적립액 (openapi getMe)
// 잔액은 point_ledger 합계, 하루 기준은 한국 날짜, 하루 한도는 DB fn_points_config()
// favorite_sensor_ids: 자주 가는 곳(A18) 중 활성·시험 아닌 센서만. 읽기 실패(칸이 없거나 스키마 캐시 지연)면 필드를 빼고 A3는 계속 200
// (필드 없음 = 이 서버는 자주 가는 곳을 저장할 수 없다. 앱은 3/3을 건너뛰고 A18을 부르지 않는다. []로 주면 앱이 3/3을 띄우고 A18이 500)

import { requireUser } from "@/lib/auth";
import { handle, json } from "@/lib/errors";
import { bmiOffset } from "@/recommend";
import { kstDate } from "@/lib/time";
import { activeSensorIds, dailyCap, favoriteSensorIds, feedbackDoneOn, ledgerSums } from "@/lib/user/queries";
import { TEST_SENSOR_ID } from "@/recommend/personal";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 자주 가는 곳: 저장값과 활성 센서를 함께 읽어 거른다. 어느 쪽이든 실패하면 null → 응답에서 필드를 뺀다 (A3 전체를 실패시키지 않는다) */
async function activeFavorites(userId: string): Promise<string[] | null> {
  try {
    const [ids, active] = await Promise.all([favoriteSensorIds(userId), activeSensorIds()]);
    return ids.filter((id) => active.has(id) && !TEST_SENSOR_ID.test(id));
  } catch (e) {
    console.error("[A3] 자주 가는 곳 읽기 실패 → 필드 생략", e instanceof Error ? e.message : e);
    return null;
  }
}

export const GET = handle(async (req: Request) => {
  const user = await requireUser(req);
  const today = kstDate(new Date());
  const [sums, cap, feedbackDone, favorites] = await Promise.all([
    ledgerSums(user.id, today),
    dailyCap(),
    feedbackDoneOn(user.id, today),
    activeFavorites(user.id),
  ]);
  return json(200, {
    user_id: user.id,
    student_id: user.student_id, // 학번(A16). 등록 전에는 null
    bmi_band: user.bmi_band,
    styles: user.styles, // 시작 설정(A2) 전에는 [] (승인된 명세 보완)
    bmi_offset_c: bmiOffset(user.bmi_band),
    feedback_offset_c: user.feedback_offset_c,
    request_offset_c: user.request_offset_c,
    balance: sums.balance,
    today_collect_points: sums.todayCollect,
    daily_cap: cap,
    today_feedback_done: feedbackDone,
    // 자주 가는 곳(A18). 고르지 않았으면 [], 읽지 못하면 필드 없음
    ...(favorites === null ? {} : { favorite_sensor_ids: favorites }),
  });
});
