// A17 POST /v1/auth/student-login — 학번 로그인(식별용 학번으로 새 토큰 발급). 비밀번호 없음: 학번을 아는 사람은 로그인할 수 있다(팀 결정, 12/6)
// 인증 헤더 없이 부른다. 순서: 본문 검사(400) → 새 토큰으로 바꾸기(없는 학번이면 404 NOT_FOUND)
// 새 토큰을 저장하면 그 계정의 예전 토큰(다른 기기)은 401이 된다. 토큰 원문은 이 응답에만 싣고 로그에 남기지 않는다.

import { hashToken, issueToken } from "@/lib/auth";
import { ApiError, handle, json } from "@/lib/errors";
import { rotateTokenByStudentId } from "@/lib/user/queries";
import { parseBody, studentLoginBody } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handle(async (req: Request) => {
  const { student_id } = await parseBody(req, studentLoginBody);
  const token = issueToken();
  const userId = await rotateTokenByStudentId(student_id, hashToken(token));
  if (userId === null) throw new ApiError("NOT_FOUND", "등록된 학번이 없어요");
  // 필드 이름: A1과 같다
  return json(200, { user_id: userId, token });
});
