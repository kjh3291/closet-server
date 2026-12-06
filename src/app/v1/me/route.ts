// A3 GET /v1/me — 내 설정, 보정값, 포인트 잔액, 오늘 수집 적립액 (openapi getMe)
// 잔액은 point_ledger 합계, 하루 기준은 한국 날짜, 하루 한도는 DB fn_points_config()

import { requireUser } from "@/lib/auth";
import { handle, json } from "@/lib/errors";
import { bmiOffset } from "@/recommend";
import { kstDate } from "@/lib/time";
import { dailyCap, feedbackDoneOn, ledgerSums } from "@/lib/user/queries";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async (req: Request) => {
  const user = await requireUser(req);
  const today = kstDate(new Date());
  const [sums, cap, feedbackDone] = await Promise.all([
    ledgerSums(user.id, today),
    dailyCap(),
    feedbackDoneOn(user.id, today),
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
  });
});
