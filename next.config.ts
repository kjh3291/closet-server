import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // API 서버라 응답에 X-Powered-By 헤더를 붙이지 않는다
  poweredByHeader: false,
};

export default nextConfig;
