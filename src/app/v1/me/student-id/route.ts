// A16 PUT /v1/me/student-id — 학번 등록·해제 (식별용, 인증에 쓰지 않는다)
// 순서: 토큰(401) → 본문 검사(400) → 저장(다른 계정이 이미 쓰면 409 STUDENT_ID_TAKEN)

import { requireUser } from "@/lib/auth";
import { handle, json } from "@/lib/errors";
import { updateStudentId } from "@/lib/user/queries";
import { parseBody, studentIdBody } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const PUT = handle(async (req: Request) => {
  const user = await requireUser(req);
  const { student_id } = await parseBody(req, studentIdBody);
  await updateStudentId(user.id, student_id);
  return json(200, { student_id });
});
