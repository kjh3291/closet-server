// 사용자 API 테스트 공용: 요청 만들기, 응답 읽기, 가짜 사용자
import type { FakeDb } from "./fake-db";

export const USER_ID = "11111111-1111-4111-8111-111111111111";
export const OTHER_ID = "22222222-2222-4222-8222-222222222222";

export const state: { fake: FakeDb | null } = { fake: null };

const AUTH = { authorization: "Bearer ck_test" };

export function get(path: string, auth = true): Request {
  return new Request(`http://localhost${path}`, { headers: auth ? AUTH : {} });
}

export function send(method: string, path: string, body: unknown): Request {
  return new Request(`http://localhost${path}`, {
    method,
    headers: { ...AUTH, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function read(res: Response): Promise<{ status: number; body: Record<string, unknown> }> {
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}
