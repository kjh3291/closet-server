import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";

describe("응답 헤더 (next.config.ts)", () => {
  it("모든 경로에 iframe 끼워 넣기 차단 헤더", async () => {
    const rules = await nextConfig.headers!();
    const all = rules.find((r) => r.source === "/:path*");
    expect(all?.headers).toEqual(
      expect.arrayContaining([
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
      ]),
    );
  });
});
