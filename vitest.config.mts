import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    include: ["tests/unit/**/*.test.ts"],
    environment: "node",
    // 배포 환경(Vercel)과 CI는 UTC다. 한국 시간 PC에서도 같은 조건으로 돌려 시간대 결함을 잡는다
    env: { TZ: "UTC" },
    testTimeout: 10_000,
  },
});
