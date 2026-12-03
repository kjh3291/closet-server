import { describe, expect, it } from "vitest";
import {
  EMPTY,
  addDays,
  changedFields,
  feedbackByBand,
  formatDateTime,
  formatOffset,
  formatPointDelta,
  formatTemp,
  parseIntField,
  sumFeedback,
  todayKst,
} from "@/app/admin/_lib/format";
import type { DailyStat } from "@/app/admin/_lib/types";

// 관리자 웹(src/app/admin) 표시용 변환 함수

describe("시각·날짜 (한국 시간)", () => {
  it("UTC 시각을 한국 시간 MM-DD HH:mm으로", () => {
    expect(formatDateTime("2026-12-02T15:05:00Z")).toBe("12-03 00:05");
  });

  it("없거나 잘못된 값은 빈칸 기호", () => {
    expect(formatDateTime(null)).toBe(EMPTY);
    expect(formatDateTime(undefined)).toBe(EMPTY);
    expect(formatDateTime("not-a-date")).toBe(EMPTY);
  });

  it("오늘 날짜는 한국 기준: UTC 15시 이후면 다음 날", () => {
    expect(todayKst(new Date("2026-12-02T14:59:00Z"))).toBe("2026-12-02");
    expect(todayKst(new Date("2026-12-02T15:00:00Z"))).toBe("2026-12-03");
  });

  it("날짜 더하기·빼기 (월 경계)", () => {
    expect(addDays("2026-12-03", -6)).toBe("2026-11-27");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
});

describe("숫자 표시", () => {
  it("기온은 소수 첫째 자리", () => {
    expect(formatTemp(3.12)).toBe("3.1℃");
    expect(formatTemp(-0.05)).toBe("-0.1℃");
    expect(formatTemp(null)).toBe(EMPTY);
  });

  it("보정값은 부호를 붙인다", () => {
    expect(formatOffset(0.5)).toBe("+0.5℃");
    expect(formatOffset(-1)).toBe("−1.0℃");
    expect(formatOffset(0)).toBe("0℃");
  });

  it("포인트 증감은 천 단위 구분과 부호", () => {
    expect(formatPointDelta(100)).toBe("+100P");
    expect(formatPointDelta(-1000)).toBe("−1,000P");
  });

  it("정수 입력만 받는다", () => {
    expect(parseIntField(" 12 ")).toBe(12);
    expect(parseIntField("0")).toBe(0);
    expect(parseIntField("")).toBeNull();
    expect(parseIntField("1.5")).toBeNull();
    expect(parseIntField("abc")).toBeNull();
  });
});

describe("PATCH 본문: 바뀐 항목만", () => {
  const original = { name: "아침밥", cost: 1000, stock: 5, valid_days: 7, active: true, issued_count: 3 };
  const keys = ["name", "cost", "stock", "valid_days", "active"] as const;

  it("바뀐 칸만 담는다", () => {
    expect(changedFields(original, { ...original, cost: 1200, active: false }, keys)).toEqual({ cost: 1200, active: false });
  });

  it("아무것도 안 바뀌면 빈 객체(저장 버튼을 끈다)", () => {
    expect(changedFields(original, { ...original }, keys)).toEqual({});
  });

  it("keys에 없는 항목(발급 수 등)은 보내지 않는다", () => {
    expect(changedFields(original, { ...original, issued_count: 99 }, keys)).toEqual({});
  });
});

describe("통계 피드백 합계", () => {
  const daily: DailyStat[] = [
    { date: "2026-12-03", collections: 4, active_users: 2, coupons_issued: 1, feedback: { B3: { COLD: 2, OK: 1 }, B2: { HOT: 1 } } },
    { date: "2026-12-04", collections: 1, active_users: 1, coupons_issued: 0, feedback: { B3: { OK: 3 }, B10: { COLD: 1 } } },
  ];

  it("하루치 구간을 합친다(빠진 값은 0)", () => {
    expect(sumFeedback(daily[0]!.feedback)).toEqual({ COLD: 2, OK: 1, HOT: 1 });
  });

  it("기간 전체를 구간별로 합치고 구간 번호 순으로 정렬", () => {
    expect(feedbackByBand(daily)).toEqual([
      { band: "B2", counts: { COLD: 0, OK: 0, HOT: 1 } },
      { band: "B3", counts: { COLD: 2, OK: 4, HOT: 0 } },
      { band: "B10", counts: { COLD: 1, OK: 0, HOT: 0 } },
    ]);
  });
});
