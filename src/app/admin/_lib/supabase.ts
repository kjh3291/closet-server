// 관리자 웹(브라우저)용 Supabase 클라이언트. 로그인(M1)과 access token 갱신에만 쓴다.
// DB는 직접 읽지 않는다: 테이블 권한은 서버 전용 키에만 있고, 화면은 /v1/admin/* API만 부른다.
// 공개 키(publishable)만 쓴다. 서버 비밀 키(SUPABASE_SECRET_KEY)는 절대 여기서 읽지 않는다.

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let client: SupabaseClient | null = null;

// NEXT_PUBLIC_ 값은 빌드 때 코드에 박히므로 process.env.이름 형태 그대로 써야 한다.
// 그래서 Vercel에서 값을 넣거나 고친 뒤에는 다시 빌드(Redeploy)해야 반영된다.
const PUBLIC_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const PUBLIC_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

/** 빠진 공개 환경 변수 이름. 비어 있으면 설정 완료. 화면이 멈추지 않고 안내하도록 먼저 확인하는 용도 */
export function missingPublicEnv(): string[] {
  const missing: string[] = [];
  if (!PUBLIC_URL) missing.push("NEXT_PUBLIC_SUPABASE_URL");
  if (!PUBLIC_KEY) missing.push("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
  return missing;
}

export function supabase(): SupabaseClient {
  if (client) return client;
  const url = PUBLIC_URL;
  const key = PUBLIC_KEY;
  if (!url || !key) {
    throw new Error(`환경 변수가 없습니다: ${missingPublicEnv().join(", ")} (.env.example 참고)`);
  }
  client = createClient(url, key, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: "closet-admin-auth" },
  });
  return client;
}
