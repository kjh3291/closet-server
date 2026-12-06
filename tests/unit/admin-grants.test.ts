// M3 운영자 지급 입력 검사 (#47)
import { describe, expect, it } from "vitest";
import { grantError } from "@/app/admin/_lib/grants";

describe("grantError", () => {
  it("포인트: 1~10,000 정수와 사유가 있으면 통과", () => {
    expect(grantError("points", "1", "", "시연 보상")).toBeNull();
    expect(grantError("points", "10000", "", "x")).toBeNull();
  });

  it("포인트: 범위 밖·숫자 아님은 안내", () => {
    for (const amount of ["0", "10001", "", "abc", "1.5"]) {
      expect(grantError("points", amount, "", "x")).toMatch(/1~10,000/);
    }
  });

  it("쿠폰: 품목을 고르지 않으면 안내", () => {
    expect(grantError("coupon", "", "", "x")).toMatch(/품목/);
    expect(grantError("coupon", "", "3", "x")).toBeNull();
  });

  it("사유: 공백만·101자는 안내, 100자는 통과", () => {
    expect(grantError("points", "10", "", "   ")).toMatch(/사유/);
    expect(grantError("points", "10", "", "가".repeat(101))).toMatch(/사유/);
    expect(grantError("points", "10", "", "가".repeat(100))).toBeNull();
  });
});
