import { describe, expect, it } from "vitest";
import { kstDate, kstHour, kstWeekStartUtc, toIsoUtc } from "@/lib/time";

describe("kstDate", () => {
  it("UTC 14:59:59는 같은 날, 15:00은 다음 날(한국 자정)", () => {
    expect(kstDate(new Date("2026-12-01T14:59:59Z"))).toBe("2026-12-01");
    expect(kstDate(new Date("2026-12-01T15:00:00Z"))).toBe("2026-12-02");
  });
  it("연말 경계", () => {
    expect(kstDate(new Date("2026-12-31T15:00:00Z"))).toBe("2027-01-01");
  });
});

describe("kstWeekStartUtc (한국 월요일 0시 = 일요일 15:00Z)", () => {
  // 2026-12-07은 월요일
  it("한국 월요일 0시 정각이면 그 주의 시작", () => {
    expect(kstWeekStartUtc(new Date("2026-12-06T15:00:00Z"))).toBe("2026-12-06T15:00:00Z");
  });
  it("1초 전(한국 일요일 23:59:59)은 지난주", () => {
    expect(kstWeekStartUtc(new Date("2026-12-06T14:59:59Z"))).toBe("2026-11-29T15:00:00Z");
  });
  it("주중·일요일 밤", () => {
    expect(kstWeekStartUtc(new Date("2026-12-09T03:00:00Z"))).toBe("2026-12-06T15:00:00Z"); // 수요일
    expect(kstWeekStartUtc(new Date("2026-12-13T14:00:00Z"))).toBe("2026-12-06T15:00:00Z"); // 한국 일요일 23시
  });
  it("월·연 경계를 넘는다", () => {
    // 2027-01-01(금) → 그 주 월요일 2026-12-28 KST
    expect(kstWeekStartUtc(new Date("2027-01-01T00:00:00Z"))).toBe("2026-12-27T15:00:00Z");
  });
});

describe("toIsoUtc", () => {
  it("초 단위, Z로 끝난다", () => {
    expect(toIsoUtc(new Date("2026-12-03T00:12:30.789Z"))).toBe("2026-12-03T00:12:30Z");
    expect(toIsoUtc("2026-12-03T09:12:30+09:00")).toBe("2026-12-03T00:12:30Z");
    expect(toIsoUtc("2026-12-03T00:12:30.123456+00:00")).toBe("2026-12-03T00:12:30Z");
  });
  it("잘못된 시각은 예외", () => {
    expect(() => toIsoUtc("nope")).toThrow(RangeError);
  });
});

describe("kstHour", () => {
  it("UTC 14:59는 한국 23시, 15:00은 한국 0시", () => {
    expect(kstHour(new Date("2026-12-01T14:59:59Z"))).toBe(23);
    expect(kstHour(new Date("2026-12-01T15:00:00Z"))).toBe(0);
    expect(kstHour(new Date("2026-12-11T00:40:00Z"))).toBe(9);
  });
});
