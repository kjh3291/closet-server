// A17 POST /v1/auth/student-login — 학번 로그인(학번 + PIN 4자리로 새 토큰 발급)
// PIN은 가벼운 보호다: 학번을 알고 PIN을 맞히면 로그인할 수 있다(팀 결정, 12/6). 10분 동안 5번까지만 시도할 수 있다(429 LOGIN_LOCKED).
// 인증 헤더 없이 부른다. 순서: 본문 검사(400) → DB에서 시도 예약(잠김 429) → PIN 비교(401) → 새 토큰으로 바꾸기(200)
// 시도는 PIN을 비교하기 전에 DB가 먼저 센다(fn_pin_login_attempt). 동시 요청을 많이 보내도 잠금 창마다 비교는 최대 5번이다.
// 없는 학번과 틀린 PIN은 같은 401·같은 문구로 답하고, 없는 학번에도 scrypt를 한 번 돌려 걸리는 시간을 맞춘다.
// 새 토큰을 저장하면 그 계정의 예전 토큰(다른 기기)은 401이 된다. 토큰·PIN 원문과 해시는 로그에 남기지 않는다.

import { DUMMY_PIN_HASH, hashToken, issueToken, verifyPin } from "@/lib/auth";
import { ApiError, handle, json } from "@/lib/errors";
import { completeStudentLogin, reserveLoginAttempt } from "@/lib/user/queries";
import { parseBody, studentLoginBody } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const WRONG = "학번 또는 PIN이 맞지 않아요";

export const POST = handle(async (req: Request) => {
  const { student_id, pin } = await parseBody(req, studentLoginBody);
  const attempt = await reserveLoginAttempt(student_id);
  if (attempt.status === "LOCKED") throw new ApiError("LOGIN_LOCKED");
  if (attempt.status === "NONE") {
    await verifyPin(pin, DUMMY_PIN_HASH);
    throw new ApiError("UNAUTHORIZED", WRONG);
  }
  // 틀리면 401. 실패는 예약할 때 이미 세었다
  if (!(await verifyPin(pin, attempt.pinHash))) throw new ApiError("UNAUTHORIZED", WRONG);

  const token = issueToken();
  const userId = await completeStudentLogin(attempt.userId, student_id, hashToken(token));
  if (userId === null) throw new ApiError("UNAUTHORIZED", WRONG);
  // 필드 이름: A1과 같다
  return json(200, { user_id: userId, token });
});
