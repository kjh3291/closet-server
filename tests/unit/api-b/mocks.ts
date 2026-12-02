// vi.mock 팩토리에서 부르는 가짜 모듈 (DB·인증). 네트워크를 쓰지 않는다.
import { vi } from "vitest";
import { ApiError } from "@/lib/errors";
import { USER_ID } from "./setup";

export const callFn = vi.fn();

export const user = { request_offset_c: -0.5 };

export async function requireUser(req: Request) {
  if (req.headers.get("authorization") === null) throw new ApiError("UNAUTHORIZED");
  return {
    id: USER_ID,
    bmi_band: "NORMAL",
    styles: ["CASUAL"],
    feedback_offset_c: 0,
    request_offset_c: user.request_offset_c,
    is_test: false,
    created_at: "2026-11-01T00:00:00Z",
  };
}
