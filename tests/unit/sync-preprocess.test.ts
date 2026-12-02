// src/sync preprocess (연구실 데이터 전처리) 단위 테스트
// 기준: 11/30 통합 설계 3.6 "연구실 데이터 전처리", FR-05, openapi Dropped(B1 sync.dropped)

import { describe, expect, it } from "vitest";
import { type LabReading, preprocess } from "@/sync";

const NOW = new Date("2026-12-03T00:30:00Z");
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString();

const reading = (over: Partial<LabReading> = {}): LabReading => ({
  sensorId: "S12",
  temperatureC: 3,
  eco2Ppm: 612,
  measuredAt: minutesAgo(2),
  ...over,
});

const NONE_DROPPED = { stale: 0, duplicate: 0, zero: 0, out_of_range: 0 };

describe("preprocess — 통과", () => {
  it("정상 값은 그대로 통과하고 버린 건수는 모두 0", () => {
    const raw = [reading(), reading({ sensorId: "S13", temperatureC: -2, eco2Ppm: null })];
    expect(preprocess(raw, NOW)).toEqual({ readings: raw, dropped: NONE_DROPPED });
  });

  it("빈 목록은 빈 결과", () => {
    expect(preprocess([], NOW)).toEqual({ readings: [], dropped: NONE_DROPPED });
  });

  it("입력 순서를 유지하고 입력 배열을 바꾸지 않는다", () => {
    const raw = [reading({ sensorId: "S3" }), reading({ sensorId: "S1" }), reading({ sensorId: "S2" })];
    const copy = structuredClone(raw);
    expect(preprocess(raw, NOW).readings.map((r) => r.sensorId)).toEqual(["S3", "S1", "S2"]);
    expect(raw).toEqual(copy);
  });
});

describe("preprocess — 0값 (센서 읽기 실패: 기온과 eCO2가 모두 0)", () => {
  it("기온 0 + eCO2 0 은 버린다", () => {
    expect(preprocess([reading({ temperatureC: 0, eco2Ppm: 0 })], NOW)).toEqual({
      readings: [],
      dropped: { ...NONE_DROPPED, zero: 1 },
    });
  });

  it("기온만 0℃인 것은 실제 기온이라 남긴다", () => {
    expect(preprocess([reading({ temperatureC: 0, eco2Ppm: 450 })], NOW).readings).toHaveLength(1);
  });

  it("eCO2만 0인 것도 남긴다", () => {
    expect(preprocess([reading({ temperatureC: 4, eco2Ppm: 0 })], NOW).readings).toHaveLength(1);
  });

  it("eCO2가 없는데(null) 기온이 0이면 실패인지 알 수 없어 남긴다", () => {
    expect(preprocess([reading({ temperatureC: 0, eco2Ppm: null })], NOW).readings).toHaveLength(1);
  });
});

describe("preprocess — 범위 밖 (-30.00~50.00℃ 밖)", () => {
  it.each([-30, 50, 12.5])("%d℃ 는 남긴다 (경계 포함)", (t) => {
    expect(preprocess([reading({ temperatureC: t })], NOW).readings).toHaveLength(1);
  });

  it.each([-31, 51, -30.01, 50.01])("%d℃ 는 버린다", (t) => {
    expect(preprocess([reading({ temperatureC: t })], NOW).dropped).toEqual({ ...NONE_DROPPED, out_of_range: 1 });
  });

  it("숫자가 아닌 기온(NaN, Infinity)도 범위 밖으로 버린다", () => {
    const raw = [reading({ temperatureC: Number.NaN }), reading({ temperatureC: Number.POSITIVE_INFINITY })];
    expect(preprocess(raw, NOW).dropped).toEqual({ ...NONE_DROPPED, out_of_range: 2 });
  });
});

describe("preprocess — 오래된 값 (측정 후 1시간 초과)", () => {
  it("정확히 1시간 전은 남기고, 1시간 1초 전은 버린다", () => {
    const exact = reading({ sensorId: "S1", measuredAt: minutesAgo(60) });
    const over = reading({ sensorId: "S2", measuredAt: new Date(NOW.getTime() - 3_601_000).toISOString() });
    expect(preprocess([exact, over], NOW)).toEqual({
      readings: [exact],
      dropped: { ...NONE_DROPPED, stale: 1 },
    });
  });

  it("측정 시각을 읽을 수 없으면 오래된 값으로 버린다", () => {
    expect(preprocess([reading({ measuredAt: "어제 오후" })], NOW).dropped).toEqual({ ...NONE_DROPPED, stale: 1 });
  });

  it("1분 넘게 미래인 측정 시각도 버린다 (앱 수집 검증 7단계 STALE_PACKET과 같은 규칙)", () => {
    const ok = reading({ sensorId: "S1", measuredAt: new Date(NOW.getTime() + 60_000).toISOString() });
    const future = reading({ sensorId: "S2", measuredAt: new Date(NOW.getTime() + 61_000).toISOString() });
    expect(preprocess([ok, future], NOW)).toEqual({ readings: [ok], dropped: { ...NONE_DROPPED, stale: 1 } });
  });
});

describe("preprocess — 중복 (같은 센서·같은 측정 시각)", () => {
  it("같은 센서·같은 측정 시각은 처음 것만 남긴다", () => {
    const first = reading({ temperatureC: 3 });
    const again = reading({ temperatureC: 4 });
    expect(preprocess([first, again], NOW)).toEqual({ readings: [first], dropped: { ...NONE_DROPPED, duplicate: 1 } });
  });

  it("표기만 다른 같은 시각(Z와 +09:00)도 중복으로 본다", () => {
    const utc = reading({ measuredAt: "2026-12-03T00:28:00Z" });
    const kst = reading({ measuredAt: "2026-12-03T09:28:00+09:00" });
    expect(preprocess([utc, kst], NOW).dropped.duplicate).toBe(1);
  });

  it("센서가 다르거나 시각이 다르면 중복이 아니다", () => {
    const raw = [
      reading({ sensorId: "S1", measuredAt: minutesAgo(5) }),
      reading({ sensorId: "S2", measuredAt: minutesAgo(5) }),
      reading({ sensorId: "S1", measuredAt: minutesAgo(6) }),
    ];
    expect(preprocess(raw, NOW).readings).toHaveLength(3);
  });

  it("버려진 값은 중복 판정에 쓰지 않는다 (0값 뒤에 온 정상 값은 남는다)", () => {
    const failed = reading({ temperatureC: 0, eco2Ppm: 0 });
    const good = reading({ temperatureC: 3.5 });
    expect(preprocess([failed, good], NOW)).toEqual({ readings: [good], dropped: { ...NONE_DROPPED, zero: 1 } });
  });
});

describe("preprocess — 사유가 겹칠 때 한 건은 한 사유로만 센다", () => {
  it("순서: 0값 → 범위 밖 → 오래된 값 → 중복", () => {
    const old = minutesAgo(120);
    const raw = [
      reading({ temperatureC: 0, eco2Ppm: 0, measuredAt: old }), // 0값이면서 오래됨 → zero
      reading({ temperatureC: 80, measuredAt: old }), // 범위 밖이면서 오래됨 → out_of_range
    ];
    expect(preprocess(raw, NOW).dropped).toEqual({ stale: 0, duplicate: 0, zero: 1, out_of_range: 1 });
  });

  it("버린 건수 합 + 남은 건수 = 입력 건수", () => {
    const raw = [
      reading({ sensorId: "S1" }),
      reading({ sensorId: "S1" }),
      reading({ sensorId: "S2", temperatureC: 0, eco2Ppm: 0 }),
      reading({ sensorId: "S3", temperatureC: -40 }),
      reading({ sensorId: "S4", measuredAt: minutesAgo(90) }),
      reading({ sensorId: "S5" }),
    ];
    const { readings, dropped } = preprocess(raw, NOW);
    const droppedTotal = dropped.stale + dropped.duplicate + dropped.zero + dropped.out_of_range;
    expect(readings.length + droppedTotal).toBe(raw.length);
    expect(dropped).toEqual({ stale: 1, duplicate: 1, zero: 1, out_of_range: 1 });
  });
});
