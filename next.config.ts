import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // API 서버라 응답에 X-Powered-By 헤더를 붙이지 않는다
  poweredByHeader: false,
  // 관리자 화면을 다른 사이트가 iframe으로 감싸지 못하게 한다(클릭재킹). API·관리자 웹 모두 끼워 넣을 일이 없다
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        ],
      },
    ];
  },
};

export default nextConfig;
