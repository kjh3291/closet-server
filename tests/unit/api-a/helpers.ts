// api-a 테스트 공용: 사용자 고정값과 요청 만들기. DB는 각 테스트 파일에서 vi.mock으로 막는다(네트워크 없음).

import type { UserRow } from "@/lib/auth";

export const USER_ID = "11111111-1111-4111-8111-111111111111";

export function user(over: Partial<UserRow> = {}): UserRow {
  return {
    id: USER_ID,
    bmi_band: "THIN",
    styles: ["MINIMAL", "CASUAL"],
    feedback_offset_c: -0.5,
    request_offset_c: 0,
    is_test: false,
    student_id: null,
    created_at: "2026-12-01T00:00:00Z",
    ...over,
  };
}

export function req(path: string, init: { method?: string; body?: unknown; raw?: string } = {}): Request {
  const headers: Record<string, string> = { authorization: "Bearer ck_test" };
  let body: string | undefined;
  if (init.raw !== undefined) body = init.raw;
  else if (init.body !== undefined) body = JSON.stringify(init.body);
  if (body !== undefined) headers["content-type"] = "application/json";
  return new Request(`http://localhost${path}`, { method: init.method ?? "GET", headers, body });
}
