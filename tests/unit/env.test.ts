import { afterEach, describe, expect, it, vi } from "vitest";
import { env } from "@/lib/env";

afterEach(() => vi.unstubAllEnvs());

describe("env", () => {
  it("빠진 필수 변수 이름을 모두 알려 주고 값은 알려 주지 않는다", () => {
    vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:54321");
    vi.stubEnv("SUPABASE_SECRET_KEY", "");
    vi.stubEnv("JOB_SECRET", "");
    expect(() => env()).toThrow(/SUPABASE_SECRET_KEY, JOB_SECRET/);
    expect(() => env()).not.toThrow(/127\.0\.0\.1/);
  });
  it("다 있으면 돌려준다. 선택 변수는 없으면 undefined", () => {
    vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:54321");
    vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_test");
    vi.stubEnv("JOB_SECRET", "job");
    vi.stubEnv("LAB_API_BASE_URL", "");
    expect(env()).toMatchObject({ JOB_SECRET: "job", LAB_API_BASE_URL: undefined });
  });
});
