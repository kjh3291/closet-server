// 관리자 웹 최상위 레이아웃. 이 서버의 화면은 관리자 웹뿐이라 <html>을 여기서 연다(공용 루트 레이아웃 없음).
// 모양은 admin.css 한 파일에서만 정한다.

import type { Metadata } from "next";
import "./admin.css";

export const metadata: Metadata = {
  title: "캠퍼스 옷장 관리자",
  robots: { index: false, follow: false },
};

export default function AdminRootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <body className="admin-body">{children}</body>
    </html>
  );
}
