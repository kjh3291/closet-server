import { describe, expect, it } from "vitest";
import { bandOf, feelTemp } from "@/lib/feel";

describe("bandOf (아래 포함·위 미포함)", () => {
  it.each([
    [-5.01, "B1"],
    [-5, "B2"],
    [-0.01, "B2"],
    [0, "B3"],
    [4.99, "B3"],
    [5, "B4"],
    [9.99, "B4"],
    [10, "B5"],
    [14.99, "B5"],
    [15, "B6"],
    [40, "B6"],
  ] as const)("%d℃ → %s", (t, band) => {
    expect(bandOf(t)).toBe(band);
  });

  it("숫자가 아니면 예외", () => {
    expect(() => bandOf(Number.NaN)).toThrow();
  });
});

describe("feelTemp", () => {
  it("openapi 예시: 3.10 + THIN(-1) + 피드백 -0.5 + 요청 0 = 1.60", () => {
    expect(feelTemp({ temperatureC: 3.1, bmiBand: "THIN", feedbackOffsetC: -0.5, requestOffsetC: 0 })).toEqual({
      feel_temp_c: 1.6,
      adjustments: { bmi_c: -1, feedback_c: -0.5, request_c: 0 },
    });
  });

  it("BMI 보정: THIN -1, NORMAL 0, HEAVY +1, null 0", () => {
    const f = (b: "THIN" | "NORMAL" | "HEAVY" | null) =>
      feelTemp({ temperatureC: 0, bmiBand: b, feedbackOffsetC: 0, requestOffsetC: 0 }).adjustments.bmi_c;
    expect([f("THIN"), f("NORMAL"), f("HEAVY"), f(null)]).toEqual([-1, 0, 1, 0]);
  });

  it("소수 둘째 자리로 맞춘다 (부동소수 오차 제거)", () => {
    const r = feelTemp({ temperatureC: 0.1, bmiBand: null, feedbackOffsetC: 0.2 as number, requestOffsetC: 0 });
    expect(r.feel_temp_c).toBe(0.3);
    expect(feelTemp({ temperatureC: 1.0, bmiBand: "THIN", feedbackOffsetC: 0, requestOffsetC: 0 }).feel_temp_c).toBe(0);
    expect(Object.is(feelTemp({ temperatureC: 0.5, bmiBand: null, feedbackOffsetC: -0.5, requestOffsetC: 0 }).feel_temp_c, -0)).toBe(false);
  });

  it("보정이 구간 경계를 넘긴다: 5.5 + THIN(-1) + 요청 0.5 = 5.0 → B4", () => {
    const r = feelTemp({ temperatureC: 5.5, bmiBand: "THIN", feedbackOffsetC: 0, requestOffsetC: 0.5 });
    expect(r.feel_temp_c).toBe(5);
    expect(bandOf(r.feel_temp_c)).toBe("B4");
  });
});
