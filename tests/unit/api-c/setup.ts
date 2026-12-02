// 라우트 시험 공통: db()·callFn()을 메모리 DB로 바꾸고 환경 변수를 채운다.
// 각 시험 파일 맨 위에서 vi.mock("@/lib/db", dbMock)으로 연결한다.

import { createFakeDb, type FakeDb } from "./fake-db";

process.env.SUPABASE_URL = "http://fake.local";
process.env.SUPABASE_SECRET_KEY = "sb_secret_fake";
process.env.JOB_SECRET = "job-secret";
delete process.env.LAB_API_BASE_URL;

export const state: { fake: FakeDb } = { fake: createFakeDb() };
