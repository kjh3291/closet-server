// 환경 변수 읽기. 빌드 때는 값이 없을 수 있으므로 모듈을 불러올 때가 아니라 처음 쓸 때 읽는다.
// 실제 값은 .env.local(로컬) / Vercel 환경 변수에만 둔다. 이름은 .env.example 참고.

export type ServerEnv = {
  SUPABASE_URL: string;
  /** 서버 전용 키 (sb_secret_…). 브라우저로 내보내지 않는다 */
  SUPABASE_SECRET_KEY: string;
  /** 정기 작업(/internal/jobs/*) 호출용 비밀값 */
  JOB_SECRET: string;
  LAB_API_BASE_URL: string | undefined;
  LAB_API_KEY: string | undefined;
};

const REQUIRED = ["SUPABASE_URL", "SUPABASE_SECRET_KEY", "JOB_SECRET"] as const;

function read(name: string): string | undefined {
  const v = process.env[name];
  return v === undefined || v.trim() === "" ? undefined : v.trim();
}

/** 필수 환경 변수를 확인해 돌려준다. 빠진 것이 있으면 이름을 모두 적어 던진다(값은 적지 않는다). */
export function env(): ServerEnv {
  const missing = REQUIRED.filter((name) => read(name) === undefined);
  if (missing.length > 0) {
    throw new Error(`필수 환경 변수가 없습니다: ${missing.join(", ")} (.env.example 참고)`);
  }
  return {
    SUPABASE_URL: read("SUPABASE_URL")!,
    SUPABASE_SECRET_KEY: read("SUPABASE_SECRET_KEY")!,
    JOB_SECRET: read("JOB_SECRET")!,
    LAB_API_BASE_URL: read("LAB_API_BASE_URL"),
    LAB_API_KEY: read("LAB_API_KEY"),
  };
}

export type RecommendationModel = "nearest" | "personal";

/**
 * A4 기준 기온 방식 스위치 RECOMMENDATION_MODEL. 값이 없거나 이상하면 "nearest"(원래 방식),
 * 정확히 "personal"일 때만 개인화 가중 모델. env()를 거치지 않는다 — env()는 필수 변수가 없으면 던져서
 * 스위치 하나 때문에 A4가 깨지면 안 되기 때문이다.
 */
export function recommendationModel(): RecommendationModel {
  return read("RECOMMENDATION_MODEL") === "personal" ? "personal" : "nearest";
}
