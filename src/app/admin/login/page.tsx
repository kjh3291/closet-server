"use client";

// M1 관리자 로그인 (FR-14). Supabase Auth 이메일·비밀번호.
// 관리자 역할(app_metadata.role === "admin")이 없는 계정은 여기서 안내하고 로그아웃한다.
// 최종 검사는 서버 API가 다시 한다(화면 검사는 안내용).

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ConfigError, Field, Notice } from "../_components/ui";
import { signOutLocal } from "../_lib/api";
import { missingPublicEnv, supabase } from "../_lib/supabase";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const missing = missingPublicEnv();

  // 이미 로그인돼 있으면 홈으로
  useEffect(() => {
    if (missingPublicEnv().length > 0) return;
    supabase()
      .auth.getSession()
      .then(({ data }) => {
        if (data.session) router.replace("/admin");
      });
  }, [router]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { data, error: authError } = await supabase().auth.signInWithPassword({ email: email.trim(), password });
      if (authError) {
        // signInWithPassword는 통신 실패도 error로 돌려준다. 400(잘못된 이메일·비밀번호)만 비밀번호 오류로 안내한다
        setError(
          authError.status === 400
            ? "이메일 또는 비밀번호가 맞지 않아요"
            : "로그인 서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요",
        );
        return;
      }
      if (!data.user) {
        setError("이메일 또는 비밀번호가 맞지 않아요");
        return;
      }
      if (data.user.app_metadata?.role !== "admin") {
        // 관리자 역할이 없는 Supabase 계정(지금은 없음, 역할을 빠뜨린 계정 대비). 이 브라우저의 세션만 지운다
        await signOutLocal();
        setError("관리자 권한이 없는 계정이에요");
        return;
      }
      router.replace("/admin");
    } catch {
      setError("로그인 서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요");
    } finally {
      setBusy(false);
    }
  }

  if (missing.length > 0) return <ConfigError missing={missing} />;

  return (
    <main className="login">
      <form className="login-card" onSubmit={onSubmit}>
        <h1 className="page-title">캠퍼스 옷장 관리자</h1>
        <Field label="이메일">
          <input
            className="input"
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Field label="비밀번호">
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        {error && <Notice kind="error">{error}</Notice>}
        <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
          {busy ? "로그인 중…" : "로그인"}
        </button>
      </form>
    </main>
  );
}
