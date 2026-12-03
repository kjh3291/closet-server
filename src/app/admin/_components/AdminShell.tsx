"use client";

// 로그인 뒤 모든 관리자 화면을 감싸는 틀: 상단 메뉴 + 본문.
// 로그인 세션이 없으면 /admin/login으로 보낸다. 관리자 역할 검사는 API(401/403)가 한다.

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { signOutLocal } from "../_lib/api";
import { missingPublicEnv, supabase } from "../_lib/supabase";
import { ConfigError } from "./ui";

/** 상단 메뉴. 순서 = 설계 문서 화면 번호 순 */
export const NAV_ITEMS = [
  { href: "/admin", label: "홈" },
  { href: "/admin/sensors", label: "센서 상태" },
  { href: "/admin/users", label: "사용자·포인트" },
  { href: "/admin/rewards", label: "쿠폰 품목" },
  { href: "/admin/stats", label: "통계" },
  { href: "/admin/rules", label: "판단 기준" },
  { href: "/admin/requests", label: "요청 검토" },
] as const;

function isActive(pathname: string, href: string): boolean {
  if (href === "/admin") return pathname === "/admin";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function AdminShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [email, setEmail] = useState<string | null>(null);

  const missing = missingPublicEnv();

  useEffect(() => {
    if (missingPublicEnv().length > 0) return;
    let alive = true;
    const auth = supabase().auth;
    auth.getSession().then(({ data }) => {
      if (!alive) return;
      if (!data.session) {
        router.replace("/admin/login");
        return;
      }
      setEmail(data.session.user.email ?? "");
    });
    // 다른 탭에서 로그아웃하거나 토큰 갱신이 끝내 실패하면 로그인 화면으로
    const { data: sub } = auth.onAuthStateChange((_event, session) => {
      if (!session) router.replace("/admin/login");
    });
    return () => {
      alive = false;
      sub.subscription.unsubscribe();
    };
  }, [router]);

  async function logout() {
    // 공용 관리자 계정이라 이 PC의 세션만 끝낸다 (다른 PC는 로그인 유지)
    await signOutLocal();
    router.replace("/admin/login");
  }

  if (missing.length > 0) return <ConfigError missing={missing} />;

  if (email === null) {
    return <p className="admin-loading">로그인 확인 중…</p>;
  }

  return (
    <div className="admin-shell">
      <header className="admin-header">
        <Link href="/admin" className="admin-brand">
          캠퍼스 옷장 관리자
        </Link>
        <nav className="admin-nav" aria-label="관리자 메뉴">
          {NAV_ITEMS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="admin-nav-link"
              aria-current={isActive(pathname, item.href) ? "page" : undefined}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="admin-account">
          <span className="admin-account-email">{email}</span>
          <button type="button" className="btn" onClick={logout}>
            로그아웃
          </button>
        </div>
      </header>
      <main className="admin-main">{children}</main>
    </div>
  );
}
