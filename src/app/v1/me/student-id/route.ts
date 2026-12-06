// A16 PUT /v1/me/student-id — 학번 등록·해제 (식별용, 학번 로그인 A17에 쓴다)
// {student_id, pin}: 학번과 PIN 4자리 저장(PIN은 scrypt 해시만) / {student_id: null}: 학번·PIN 모두 해제
// 순서: 토큰(401) → 본문 검사(400) → 저장(다른 계정이 이미 쓰면 409 STUDENT_ID_TAKEN). 응답에 PIN은 싣지 않는다.

import { hashPin, requireUser } from "@/lib/auth";
import { handle, json } from "@/lib/errors";
import { updateStudentId } from "@/lib/user/queries";
import { parseBody, studentIdBody } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const PUT = handle(async (req: Request) => {
  const user = await requireUser(req);
  const { student_id, pin } = await parseBody(req, studentIdBody);
  const pinHash = student_id === null || pin === undefined ? null : await hashPin(pin);
  await updateStudentId(user.id, student_id, pinHash);
  return json(200, { student_id });
});
