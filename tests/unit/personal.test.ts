// 개인화 가중 모델 순수 함수 (명세 v2.1 §1·§7). DB 없이 시각을 주입해 계산만 본다.

import { describe, expect, it } from "vitest";
import type { SensorWithLatest } from "@/lib/user/sensors";
import { kstHour } from "@/lib/time";
import {
  ALL_DAYS_WEIGHT,
  AGE_DIVISOR_MIN,
  HISTORY_MIN_DAYS,
  LOOKBACK_DAYS,
  TEST_SENSOR_ID,
  WINDOW_HOURS,
  largestRemainderPct,
  personalRecommendationSource,
  pickPersonalSource,
  visitsFromSlots,
  type Visit,
} from "@/recommend/personal";

/** 한국 시각 "YYYY-MM-DD HH:MM" → Date */
const kst = (s: string) => new Date(`${s.replace(" ", "T")}:00+09:00`);
const MORNING = kst("2026-12-11 09:40");
const AFTERNOON = kst("2026-12-11 15:00");

/** 오늘(2026-12-11)에서 n일 전 한국 날짜 */
function daysAgo(n: number): string {
  const d = new Date(Date.UTC(2026, 11, 11) - n * 86_400_000);
  return d.toISOString().slice(0, 10);
}

function sensor(id: string, temp: number | null, ageMin = 0, now = MORNING, source: "LAB" | "APP" = "LAB"): SensorWithLatest {
  return {
    id,
    name: `${id.slice(1)}번`,
    lat: 36.6283,
    lng: 127.4562,
    latest: temp === null ? null : { temperature_c: temp, measured_at: new Date(now.getTime() - ageMin * 60_000).toISOString(), source },
  };
}

const visit = (sensor_id: string, kst_day: string, kst_hour: number): Visit => ({ sensor_id, kst_day, kst_hour });

// 예시 기록 (명세 §1 예시): 4번 — 08~10시 6일 + 20시 2일(전체 8일), 7번 — 14~16시 5일, 21번 — 없음
const EXAMPLE_VISITS: Visit[] = [
  ...[1, 2, 3, 4, 5, 6].map((n) => visit("S4", daysAgo(n), 8 + (n % 3))),
  visit("S4", daysAgo(7), 20),
  visit("S4", daysAgo(8), 20),
  ...[1, 2, 3, 4, 5].map((n) => visit("S7", daysAgo(n), 14 + (n % 3))),
];
const exampleSensors = (now: Date) => [sensor("S4", 11, 0, now), sensor("S7", 9, 0, now), sensor("S21", 8, 0, now)];
const FAVS = ["S4", "S7", "S21"];

const pcts = (r: ReturnType<typeof pickPersonalSource>) =>
  Object.fromEntries(r!.weighting.contributors.map((c) => [c.sensor_id, c.weight_pct]));

describe("상수 (명세 §1)", () => {
  it("이름 붙인 값", () => {
    expect([WINDOW_HOURS, LOOKBACK_DAYS, HISTORY_MIN_DAYS, ALL_DAYS_WEIGHT, AGE_DIVISOR_MIN]).toEqual([2, 30, 2, 0.2, 120]);
  });
  it("시험 센서는 S9 + 숫자 2개. S9(9번)·S90·S9000은 아니다", () => {
    expect(["S901", "S999", "S900"].every((id) => TEST_SENSOR_ID.test(id))).toBe(true);
    expect(["S9", "S90", "S9000", "S19", "S1901"].some((id) => TEST_SENSOR_ID.test(id))).toBe(false);
  });
});

describe("예시 표 (명세 §1)", () => {
  it("오전 9시(09:40): 10.40℃, 74/17/9, 대표 4번, 4번 OFTEN_NOW", () => {
    const r = pickPersonalSource({ favorites: FAVS, visits: EXAMPLE_VISITS, sensors: exampleSensors(MORNING), now: MORNING })!;
    expect(r.source).toEqual({
      type: "PERSONAL",
      sensor_id: "S4",
      name: "4번",
      distance_m: null,
      temperature_c: 10.4,
      measured_at: "2026-12-11T00:40:00Z",
      source: "LAB",
    });
    expect(r.weighting).toEqual({
      model: "personal-v1",
      basis: "FAVORITES",
      fallback: null,
      selected_count: 3,
      used_count: 3,
      contributors: [
        { sensor_id: "S4", name: "4번", temperature_c: 11, weight_pct: 74, reason: "OFTEN_NOW", age_min: 0 },
        { sensor_id: "S7", name: "7번", temperature_c: 9, weight_pct: 17, reason: "OTHER_TIMES", age_min: 0 },
        { sensor_id: "S21", name: "21번", temperature_c: 8, weight_pct: 9, reason: "SELECTED", age_min: 0 },
      ],
    });
  });

  it("오후 3시: 9.40℃, 25/66/9, 대표 7번 (비중 큰 순)", () => {
    const r = pickPersonalSource({ favorites: FAVS, visits: EXAMPLE_VISITS, sensors: exampleSensors(AFTERNOON), now: AFTERNOON })!;
    expect(r.source!.temperature_c).toBe(9.4);
    expect(r.source!.sensor_id).toBe("S7");
    expect(r.weighting.contributors.map((c) => c.sensor_id)).toEqual(["S7", "S4", "S21"]);
    expect(pcts(r)).toEqual({ S4: 25, S7: 66, S21: 9 });
    expect(r.weighting.contributors.map((c) => c.reason)).toEqual(["OFTEN_NOW", "OTHER_TIMES", "SELECTED"]);
  });

  it("기록 없는 새 사용자: 9.33℃, 34/33/33 (동률은 센서 번호 순, 대표 4번)", () => {
    const r = pickPersonalSource({ favorites: FAVS, visits: [], sensors: exampleSensors(MORNING), now: MORNING })!;
    expect(r.source!.temperature_c).toBe(9.33);
    expect(r.source!.sensor_id).toBe("S4");
    expect(r.weighting.contributors.map((c) => [c.sensor_id, c.weight_pct])).toEqual([
      ["S4", 34],
      ["S7", 33],
      ["S21", 33],
    ]);
    expect(r.weighting.contributors.every((c) => c.reason === "SELECTED")).toBe(true);
  });

  it("고른 순서와 상관없이 같은 결과", () => {
    const a = pickPersonalSource({ favorites: ["S21", "S7", "S4"], visits: EXAMPLE_VISITS, sensors: exampleSensors(MORNING), now: MORNING });
    const b = pickPersonalSource({ favorites: FAVS, visits: EXAMPLE_VISITS, sensors: exampleSensors(MORNING), now: MORNING });
    expect(a).toEqual(b);
  });
});

describe("행동 가중 b — '날' 수로 센다", () => {
  /** S1·S2를 고르고 S1에만 visits가 있을 때 S1의 비중 */
  function s1Pct(visits: Visit[], now = MORNING): number {
    const r = pickPersonalSource({ favorites: ["S1", "S2"], visits, sensors: [sensor("S1", 10, 0, now), sensor("S2", 10, 0, now)], now })!;
    return r.weighting.contributors.find((c) => c.sensor_id === "S1")!.weight_pct;
  }

  it("같은 날 같은 센서 5번(여러 시) = 1일 → b = 1 + 1 + 0.2 = 2.2", () => {
    const sameDay = [7, 8, 9, 10, 11].map((h) => visit("S1", daysAgo(1), h));
    // 2.2 / 3.2 = 68.75% → 69
    expect(s1Pct(sameDay)).toBe(69);
    expect(s1Pct([visit("S1", daysAgo(1), 9)])).toBe(69);
  });

  it("±2시간 양 끝 포함 (09:40이면 7~11시), 6시·12시는 OTHER_TIMES", () => {
    for (const h of [7, 11]) {
      const r = pickPersonalSource({ favorites: ["S1"], visits: [visit("S1", daysAgo(1), h)], sensors: [sensor("S1", 10)], now: MORNING })!;
      expect(r.weighting.contributors[0]!.reason).toBe("SOMETIMES_NOW");
    }
    for (const h of [6, 12]) {
      const r = pickPersonalSource({ favorites: ["S1"], visits: [visit("S1", daysAgo(1), h)], sensors: [sensor("S1", 10)], now: MORNING })!;
      expect(r.weighting.contributors[0]!.reason).toBe("OTHER_TIMES");
    }
  });

  it("자정 넘김: 23:30에 01시 수집은 ±2시간 안, 02시는 밖", () => {
    const night = kst("2026-12-11 23:30");
    expect(kstHour(night)).toBe(23);
    const reason = (h: number) =>
      pickPersonalSource({ favorites: ["S1"], visits: [visit("S1", daysAgo(1), h)], sensors: [sensor("S1", 10, 0, night)], now: night })!
        .weighting.contributors[0]!.reason;
    expect(reason(1)).toBe("SOMETIMES_NOW");
    expect(reason(21)).toBe("SOMETIMES_NOW");
    expect(reason(2)).toBe("OTHER_TIMES");
    // 00:30이면 22시도 안
    const early = kst("2026-12-11 00:30");
    expect(
      pickPersonalSource({ favorites: ["S1"], visits: [visit("S1", daysAgo(1), 22)], sensors: [sensor("S1", 10, 0, early)], now: early })!
        .weighting.contributors[0]!.reason,
    ).toBe("SOMETIMES_NOW");
  });

  it("이유 등급: h 3일 이상 OFTEN_NOW, 1~2일 SOMETIMES_NOW", () => {
    const reason = (n: number) =>
      pickPersonalSource({
        favorites: ["S1"],
        visits: Array.from({ length: n }, (_, i) => visit("S1", daysAgo(i), 9)),
        sensors: [sensor("S1", 10)],
        now: MORNING,
      })!.weighting.contributors[0]!.reason;
    expect([1, 2, 3].map(reason)).toEqual(["SOMETIMES_NOW", "SOMETIMES_NOW", "OFTEN_NOW"]);
  });

  it("기간: 오늘−29는 세고 오늘−30·미래 날짜는 버린다", () => {
    expect(s1Pct([visit("S1", daysAgo(29), 9)])).toBe(69);
    expect(s1Pct([visit("S1", daysAgo(30), 9)])).toBe(50);
    expect(s1Pct([visit("S1", daysAgo(-1), 9)])).toBe(50);
  });
});

describe("품질 가중 q", () => {
  /** S1(측정 ageMin분 전)·S2(방금)를 고르고 기록 없음 → S1 비중 = q / (q + 1) */
  function pair(ageMin: number) {
    return pickPersonalSource({
      favorites: ["S1", "S2"],
      visits: [],
      sensors: [sensor("S1", 20, ageMin), sensor("S2", 10, 0)],
      now: MORNING,
    })!;
  }

  it("0분 q=1.0 → 15.00℃", () => {
    expect(pair(0).source!.temperature_c).toBe(15);
  });
  it("60분 q=0.5 → (0.5×20 + 10) / 1.5 = 13.33℃, age_min 60", () => {
    const r = pair(60);
    expect(r.source!.temperature_c).toBe(13.33);
    expect(r.weighting.contributors.find((c) => c.sensor_id === "S1")!.age_min).toBe(60);
  });
  it("30분 q=0.75 → (0.75×20 + 10) / 1.75 = 14.29℃", () => {
    expect(pair(30).source!.temperature_c).toBe(14.29);
  });
  it("미래 측정(−1분) → q=1.0, age_min 0", () => {
    const r = pair(-1);
    expect(r.source!.temperature_c).toBe(15);
    expect(r.weighting.contributors.find((c) => c.sensor_id === "S1")!.age_min).toBe(0);
  });
  it("60분 초과는 제외 (used_count 1, selected_count 2)", () => {
    const r = pickPersonalSource({
      favorites: ["S1", "S2"],
      visits: [],
      sensors: [sensor("S1", 20, 61), sensor("S2", 10, 0)],
      now: MORNING,
    })!;
    expect(r.source!.temperature_c).toBe(10);
    expect(r.weighting.selected_count).toBe(2);
    expect(r.weighting.used_count).toBe(1);
    expect(r.weighting.contributors.map((c) => c.sensor_id)).toEqual(["S2"]);
  });
  it("age_min은 반올림 정수", () => {
    const r = pickPersonalSource({ favorites: ["S1"], visits: [], sensors: [sensor("S1", 10, 2.6)], now: MORNING })!;
    expect(r.weighting.contributors[0]!.age_min).toBe(3);
  });
});

describe("HISTORY 후보", () => {
  const sensors = [sensor("S1", 10), sensor("S2", 12), sensor("S3", 14)];

  it("고른 곳이 없으면 서로 다른 2일 이상 수집한 센서만 (같은 날 2회는 제외)", () => {
    const r = pickPersonalSource({
      favorites: [],
      visits: [visit("S1", daysAgo(0), 9), visit("S1", daysAgo(3), 15), visit("S2", daysAgo(1), 9), visit("S2", daysAgo(1), 10)],
      sensors,
      now: MORNING,
    })!;
    expect(r.weighting.basis).toBe("HISTORY");
    expect(r.weighting.selected_count).toBe(1);
    expect(r.weighting.contributors.map((c) => c.sensor_id)).toEqual(["S1"]);
    expect(r.source!.temperature_c).toBe(10);
  });

  it("오늘−29까지 2일이면 후보, 하루가 오늘−30이면 후보 아님", () => {
    const at = (n: number) =>
      pickPersonalSource({ favorites: [], visits: [visit("S1", daysAgo(0), 9), visit("S1", daysAgo(n), 9)], sensors, now: MORNING });
    expect(at(29)?.weighting.basis).toBe("HISTORY");
    expect(at(30)).toBeNull();
  });

  it("고른 곳이 있으면 기록이 있어도 FAVORITES (기록은 가중에만)", () => {
    const r = pickPersonalSource({
      favorites: ["S3"],
      visits: [visit("S1", daysAgo(0), 9), visit("S1", daysAgo(1), 9)],
      sensors,
      now: MORNING,
    })!;
    expect(r.weighting.basis).toBe("FAVORITES");
    expect(r.weighting.contributors.map((c) => c.sensor_id)).toEqual(["S3"]);
  });

  it("후보가 없으면 null", () => {
    expect(pickPersonalSource({ favorites: [], visits: [visit("S1", daysAgo(0), 9)], sensors, now: MORNING })).toBeNull();
    expect(pickPersonalSource({ favorites: [], visits: [], sensors, now: MORNING })).toBeNull();
  });
});

describe("후보 모두 오래됨 → source null + fallback 값", () => {
  it("FAVORITES_STALE (값이 1시간 넘음·값 없음)", () => {
    const r = pickPersonalSource({
      favorites: ["S1", "S2"],
      visits: [],
      sensors: [sensor("S1", 10, 61), sensor("S2", null)],
      now: MORNING,
    })!;
    expect(r).toEqual({
      source: null,
      weighting: { model: "personal-v1", basis: "FAVORITES", fallback: "FAVORITES_STALE", selected_count: 2, used_count: 0, contributors: [] },
    });
  });
  it("HISTORY_STALE", () => {
    const r = pickPersonalSource({
      favorites: [],
      visits: [visit("S1", daysAgo(0), 9), visit("S1", daysAgo(1), 9)],
      sensors: [sensor("S1", 10, 90)],
      now: MORNING,
    })!;
    expect(r.source).toBeNull();
    expect(r.weighting.fallback).toBe("HISTORY_STALE");
    expect(r.weighting.basis).toBe("HISTORY");
  });
});

describe("시험 센서·비활성", () => {
  it("S901은 제외, S9(9번)는 포함", () => {
    const r = pickPersonalSource({
      favorites: ["S9", "S901"],
      visits: [],
      sensors: [sensor("S9", 10), sensor("S901", 30)],
      now: MORNING,
    })!;
    expect(r.weighting.selected_count).toBe(1);
    expect(r.weighting.contributors.map((c) => c.sensor_id)).toEqual(["S9"]);
    expect(r.source!.temperature_c).toBe(10);
  });

  it("HISTORY에서도 S901은 후보가 아니다", () => {
    expect(
      pickPersonalSource({
        favorites: [],
        visits: [visit("S901", daysAgo(0), 9), visit("S901", daysAgo(1), 9)],
        sensors: [sensor("S901", 30)],
        now: MORNING,
      }),
    ).toBeNull();
  });

  it("비활성(센서 목록에 없음) 센서는 건너뛴다. 고른 곳이 모두 비활성이면 HISTORY로", () => {
    const r = pickPersonalSource({ favorites: ["S1", "S5"], visits: [], sensors: [sensor("S1", 10)], now: MORNING })!;
    expect(r.weighting.selected_count).toBe(1);
    const h = pickPersonalSource({
      favorites: ["S5"],
      visits: [visit("S1", daysAgo(0), 9), visit("S1", daysAgo(1), 9)],
      sensors: [sensor("S1", 10)],
      now: MORNING,
    })!;
    expect(h.weighting.basis).toBe("HISTORY");
  });
});

describe("동률 → 센서 번호 순", () => {
  it("S10·S2가 같은 무게면 대표는 S2, 비중 남은 1%도 S2", () => {
    const r = pickPersonalSource({
      favorites: ["S10", "S2", "S3"],
      visits: [],
      sensors: [sensor("S2", 10), sensor("S3", 10), sensor("S10", 10)],
      now: MORNING,
    })!;
    expect(r.source!.sensor_id).toBe("S2");
    expect(r.weighting.contributors.map((c) => [c.sensor_id, c.weight_pct])).toEqual([
      ["S2", 34],
      ["S3", 33],
      ["S10", 33],
    ]);
  });
});

describe("동률은 정확히 비교한다 (부동소수 오차로 순서가 바뀌지 않는다)", () => {
  it("09:40, S4 h=2 a=2와 S7 h=1 a=7: b는 둘 다 3.4 → 대표 S4, 50/50", () => {
    // 부동소수로는 1 + 2 + 0.2×2 = 3.4, 1 + 1 + 0.2×7 = 3.4000000000000004라 S7이 앞섰다
    expect(1 + 2 + ALL_DAYS_WEIGHT * 2).not.toBe(1 + 1 + ALL_DAYS_WEIGHT * 7);
    const visits = [
      visit("S4", daysAgo(1), 9),
      visit("S4", daysAgo(2), 10),
      visit("S7", daysAgo(1), 8),
      ...[2, 3, 4, 5, 6, 7].map((n) => visit("S7", daysAgo(n), 20)),
    ];
    const r = pickPersonalSource({ favorites: ["S7", "S4"], visits, sensors: [sensor("S4", 10), sensor("S7", 12)], now: MORNING })!;
    expect(r.source!.sensor_id).toBe("S4");
    expect(r.source!.temperature_c).toBe(11);
    expect(r.weighting.contributors.map((c) => [c.sensor_id, c.weight_pct, c.reason])).toEqual([
      ["S4", 50, "SOMETIMES_NOW"],
      ["S7", 50, "SOMETIMES_NOW"],
    ]);
  });

  it("세 곳이 같은 무게(b 3.4)면 남은 1%는 번호가 가장 앞선 S4", () => {
    const visits = [
      visit("S4", daysAgo(1), 9),
      visit("S4", daysAgo(2), 10),
      visit("S7", daysAgo(1), 8),
      ...[2, 3, 4, 5, 6, 7].map((n) => visit("S7", daysAgo(n), 20)),
      visit("S12", daysAgo(1), 9),
      visit("S12", daysAgo(2), 9),
    ];
    const r = pickPersonalSource({
      favorites: ["S12", "S7", "S4"],
      visits,
      sensors: [sensor("S4", 10), sensor("S7", 10), sensor("S12", 10)],
      now: MORNING,
    })!;
    expect(r.weighting.contributors.map((c) => [c.sensor_id, c.weight_pct])).toEqual([
      ["S4", 34],
      ["S7", 33],
      ["S12", 33],
    ]);
  });
});

describe("largestRemainderPct", () => {
  it("합은 항상 100", () => {
    for (const ws of [[1], [1, 1, 1], [8.6, 2, 1], [1, 1, 1, 1, 1, 1, 1], [0.5, 37, 2.2, 1]]) {
      expect(largestRemainderPct(ws).reduce((a, b) => a + b, 0)).toBe(100);
    }
  });
  it("소수 무게도 1e-9 단위로 맞춰 동률이면 앞 순서", () => {
    expect(largestRemainderPct([1 + 1 + 0.2 * 7, 1 + 2 + 0.2 * 2, 3.4])).toEqual([34, 33, 33]);
    expect(largestRemainderPct([1 + 2 + 0.2 * 2, 1 + 1 + 0.2 * 7])).toEqual([50, 50]);
  });
  it("정수 무게는 그대로 정확히: 43:10:5 → 74/17/9", () => {
    expect(largestRemainderPct([43, 10, 5])).toEqual([74, 17, 9]);
  });
});

describe("personalRecommendationSource (A4 personal 경로)", () => {
  const BASE = { lat: 36.6283, lng: 127.4562 };

  it("개인화 결과가 있으면 PERSONAL + weighting", () => {
    const s = personalRecommendationSource({ favorites: FAVS, visits: EXAMPLE_VISITS }, exampleSensors(MORNING), BASE, MORNING);
    expect(s.type).toBe("PERSONAL");
    expect(s.distance_m).toBeNull();
    expect(s.weighting?.basis).toBe("FAVORITES");
  });

  it("후보가 없으면 지금 방식(위치 있으면 NEAREST) + weighting null", () => {
    const s = personalRecommendationSource({ favorites: [], visits: [] }, [sensor("S1", 10)], BASE, MORNING);
    expect(s).toEqual({
      type: "NEAREST",
      sensor_id: "S1",
      name: "1번",
      distance_m: 0,
      temperature_c: 10,
      measured_at: "2026-12-11T00:40:00Z",
      source: "LAB",
      weighting: null,
    });
  });

  it("후보가 모두 오래되면 지금 방식 결과 + fallback 모양", () => {
    const s = personalRecommendationSource({ favorites: ["S2"] , visits: [] }, [sensor("S1", 10), sensor("S2", 5, 120)], null, MORNING);
    expect(s.type).toBe("CAMPUS_MEDIAN");
    expect(s.temperature_c).toBe(10);
    expect(s.weighting).toEqual({
      model: "personal-v1",
      basis: "FAVORITES",
      fallback: "FAVORITES_STALE",
      selected_count: 1,
      used_count: 0,
      contributors: [],
    });
  });

  it("fallback + NONE", () => {
    const s = personalRecommendationSource({ favorites: ["S2"], visits: [] }, [sensor("S2", 5, 120)], null, MORNING);
    expect(s.type).toBe("NONE");
    expect(s.weighting?.fallback).toBe("FAVORITES_STALE");
  });
});

describe("visitsFromSlots (fn_personal_visits 결과 풀기)", () => {
  it("센서마다 한 줄의 'YYYY-MM-DD HH' 목록을 (센서, 날, 시)로 푼다", () => {
    expect(
      visitsFromSlots([
        { sensor_id: "S4", slots: ["2026-12-11 09", "2026-12-10 00", "2026-11-12 23"] },
        { sensor_id: "S7", slots: ["2026-12-11 15"] },
      ]),
    ).toEqual([
      visit("S4", "2026-12-11", 9),
      visit("S4", "2026-12-10", 0),
      visit("S4", "2026-11-12", 23),
      visit("S7", "2026-12-11", 15),
    ]);
  });

  it("빈 목록·모양이 다른 줄과 칸은 버린다", () => {
    expect(visitsFromSlots([])).toEqual([]);
    expect(
      visitsFromSlots([
        { sensor_id: "S1", slots: [] },
        { sensor_id: "S2", slots: null },
        { sensor_id: 3, slots: ["2026-12-11 09"] },
        { sensor_id: "S4", slots: ["2026-12-11 9", "2026-12-11", "2026-12-11 24", 9, null, "2026-12-11 09:00", "2026-12-11 08"] },
      ]),
    ).toEqual([visit("S4", "2026-12-11", 8)]);
  });

  it("1500칸(5곳 × 10시 × 30일)도 모두 풀고, 예시와 같은 계산 결과를 낸다", () => {
    const rows = ["S1", "S2", "S3", "S4", "S5"].map((id) => ({
      sensor_id: id,
      slots: Array.from({ length: 30 }, (_, d) => Array.from({ length: 10 }, (_, h) => `${daysAgo(d)} ${String(8 + h).padStart(2, "0")}`)).flat(),
    }));
    expect(visitsFromSlots(rows)).toHaveLength(1500);

    const slotsOf = (id: string) => EXAMPLE_VISITS.filter((v) => v.sensor_id === id).map((v) => `${v.kst_day} ${String(v.kst_hour).padStart(2, "0")}`);
    const parsed = visitsFromSlots([
      { sensor_id: "S4", slots: slotsOf("S4") },
      { sensor_id: "S7", slots: slotsOf("S7") },
    ]);
    const fromSlots = pickPersonalSource({ favorites: FAVS, visits: parsed, sensors: exampleSensors(MORNING), now: MORNING });
    expect(fromSlots).toEqual(pickPersonalSource({ favorites: FAVS, visits: EXAMPLE_VISITS, sensors: exampleSensors(MORNING), now: MORNING }));
    expect(pcts(fromSlots)).toEqual({ S4: 74, S7: 17, S21: 9 });
  });
});
