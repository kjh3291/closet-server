// src/recommend (체감 기온·구간·의복 선택) 단위 테스트
// 기준: 11/30 통합 설계 3.5, 수용 기준 AC-02, API 명세 A4 예시

import { describe, expect, it } from "vitest";
import { type Band, type Cloth, NO_DATA_MESSAGE, bandOf, bmiOffset, feelTemp, recommend } from "@/recommend";

/** 설계 3.5 의복 22벌 (스타일별 아우터 12벌 + 공용 10벌) */
const DESIGN_CLOTHES: Cloth[] = [
  { id: "padding_long_01", name: "롱패딩", slot: "OUTER", style: "MINIMAL", bands: ["B1", "B2"] },
  { id: "padding_short_01", name: "숏패딩", slot: "OUTER", style: "CASUAL", bands: ["B1", "B2"] },
  { id: "puffer_over_01", name: "오버핏 푸퍼", slot: "OUTER", style: "STREET", bands: ["B1", "B2"] },
  { id: "down_sport_01", name: "스포츠 다운 점퍼", slot: "OUTER", style: "SPORTY", bands: ["B1", "B2"] },
  { id: "coat_wool_01", name: "울 코트", slot: "OUTER", style: "MINIMAL", bands: ["B3", "B4"] },
  { id: "fleece_basic_01", name: "플리스 재킷", slot: "OUTER", style: "CASUAL", bands: ["B3", "B4"] },
  { id: "jumper_over_01", name: "오버핏 점퍼", slot: "OUTER", style: "STREET", bands: ["B3", "B4"] },
  { id: "padding_light_01", name: "경량 패딩", slot: "OUTER", style: "SPORTY", bands: ["B3", "B4"] },
  { id: "jacket_tailored_01", name: "테일러드 재킷", slot: "OUTER", style: "MINIMAL", bands: ["B5", "B6"] },
  { id: "cardigan_thin_01", name: "얇은 가디건", slot: "OUTER", style: "CASUAL", bands: ["B5", "B6"] },
  { id: "jacket_denim_01", name: "데님 재킷", slot: "OUTER", style: "STREET", bands: ["B5", "B6"] },
  { id: "windbreaker_basic_01", name: "바람막이", slot: "OUTER", style: "SPORTY", bands: ["B5", "B6"] },
  { id: "knit_thick_01", name: "두꺼운 니트", slot: "TOP", style: "COMMON", bands: ["B1"] },
  { id: "knit_basic_01", name: "기본 니트", slot: "TOP", style: "COMMON", bands: ["B2", "B3"] },
  { id: "mtm_basic_01", name: "맨투맨", slot: "TOP", style: "COMMON", bands: ["B4"] },
  { id: "tshirt_long_01", name: "긴팔 티셔츠", slot: "TOP", style: "COMMON", bands: ["B5"] },
  { id: "tshirt_short_01", name: "반팔 티셔츠", slot: "TOP", style: "COMMON", bands: ["B6"] },
  { id: "pants_fleece_01", name: "기모 바지", slot: "BOTTOM", style: "COMMON", bands: ["B1"] },
  { id: "pants_slacks_01", name: "슬랙스", slot: "BOTTOM", style: "COMMON", bands: ["B2", "B3", "B4"] },
  { id: "pants_cotton_01", name: "면바지", slot: "BOTTOM", style: "COMMON", bands: ["B5", "B6"] },
  { id: "beanie_knit_01", name: "니트 비니", slot: "ACC", style: "COMMON", bands: ["B1"] },
  { id: "scarf_gray_01", name: "회색 목도리", slot: "ACC", style: "COMMON", bands: ["B2", "B3"] },
];

const ids = (band: Band, styles: string[], clothes: Cloth[] = DESIGN_CLOTHES) =>
  recommend({ band, styles, clothes }).outfit.map((o) => o.item_id);

describe("bandOf — 하한 포함·상한 미포함 (설계 3.5)", () => {
  it.each([
    [-12, "B1"],
    [-5.01, "B1"],
    [-5, "B2"],
    [-0.01, "B2"],
    [0, "B3"],
    [4.5, "B3"], // AC-02
    [4.99, "B3"],
    [5, "B4"], // AC-02
    [9.99, "B4"],
    [10, "B5"],
    [14.99, "B5"],
    [15, "B6"],
    [35, "B6"],
  ] as const)("%d℃ → %s", (t, band) => {
    expect(bandOf(t)).toBe(band);
  });

  it("숫자가 아니면 예외 (잘못된 기온으로 조용히 추천하지 않는다)", () => {
    expect(() => bandOf(Number.NaN)).toThrow(RangeError);
    expect(() => bandOf(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
});

describe("bmiOffset — 저체중 -1.0 / 정상 0 / 과체중 +1.0", () => {
  it("구간별 보정값, 시작 설정 전(null)은 0", () => {
    expect([bmiOffset("THIN"), bmiOffset("NORMAL"), bmiOffset("HEAVY"), bmiOffset(null)]).toEqual([-1, 0, 1, 0]);
  });
});

describe("feelTemp — 센서 기온 + BMI + 피드백 + 맞춤 요청", () => {
  it("대표 시나리오: 3℃ + THIN(-1.0) + 피드백 -0.5 = 1.50℃", () => {
    expect(feelTemp({ temperatureC: 3, bmiBand: "THIN", feedbackOffsetC: -0.5, requestOffsetC: 0 })).toEqual({
      feelTempC: 1.5,
      adjustments: { bmi_c: -1, feedback_c: -0.5, request_c: 0 },
    });
  });

  it("맞춤 요청 보정도 더한다", () => {
    const r = feelTemp({ temperatureC: 10, bmiBand: "NORMAL", feedbackOffsetC: 0.5, requestOffsetC: -1 });
    expect(r.feelTempC).toBe(9.5);
    expect(r.adjustments).toEqual({ bmi_c: 0, feedback_c: 0.5, request_c: -1 });
  });

  it("AC-02: 같은 센서 기온이라도 BMI 구간에 따라 체감 기온이 다르다", () => {
    const at = (b: "THIN" | "NORMAL" | "HEAVY") =>
      feelTemp({ temperatureC: 5.5, bmiBand: b, feedbackOffsetC: 0, requestOffsetC: 0 }).feelTempC;
    expect([at("THIN"), at("NORMAL"), at("HEAVY")]).toEqual([4.5, 5.5, 6.5]);
    expect(bandOf(at("THIN"))).toBe("B3");
    expect(bandOf(at("NORMAL"))).toBe("B4");
  });

  it("소수 둘째 자리로 맞춰 부동소수 오차가 구간을 바꾸지 않는다", () => {
    // 0.1 + 0.2 = 0.30000000000000004, 4.6 - 0.1 = 4.499999999999999
    expect(feelTemp({ temperatureC: 0.1, bmiBand: null, feedbackOffsetC: 0.2, requestOffsetC: 0 }).feelTempC).toBe(0.3);
    expect(feelTemp({ temperatureC: 5.12, bmiBand: null, feedbackOffsetC: -0.12, requestOffsetC: 0 }).feelTempC).toBe(5);
  });

  it("-0을 돌려주지 않는다 (JSON에 -0이 나가지 않게)", () => {
    // 0.3 - 0.1 - 0.2 = -2.7e-17 → 그냥 반올림하면 -0
    const r = feelTemp({ temperatureC: 0.3, bmiBand: null, feedbackOffsetC: -0.1, requestOffsetC: -0.2 });
    expect(Object.is(r.feelTempC, 0)).toBe(true);
  });
});

describe("recommend — 의복 선택 (설계 3.5)", () => {
  it("대표 시나리오 B3 + MINIMAL 우선: 울 코트 + 기본 니트 + 슬랙스 + 회색 목도리", () => {
    expect(recommend({ band: "B3", styles: ["MINIMAL", "CASUAL"], clothes: DESIGN_CLOTHES }).outfit).toEqual([
      { slot: "OUTER", item_id: "coat_wool_01", name: "울 코트" },
      { slot: "TOP", item_id: "knit_basic_01", name: "기본 니트" },
      { slot: "BOTTOM", item_id: "pants_slacks_01", name: "슬랙스" },
      { slot: "ACC", item_id: "scarf_gray_01", name: "회색 목도리" },
    ]);
  });

  it.each([
    ["B1", ["padding_long_01", "knit_thick_01", "pants_fleece_01", "beanie_knit_01"]],
    ["B2", ["padding_long_01", "knit_basic_01", "pants_slacks_01", "scarf_gray_01"]],
    ["B3", ["coat_wool_01", "knit_basic_01", "pants_slacks_01", "scarf_gray_01"]],
    ["B4", ["coat_wool_01", "mtm_basic_01", "pants_slacks_01", null]],
    ["B5", ["jacket_tailored_01", "tshirt_long_01", "pants_cotton_01", null]],
    ["B6", ["jacket_tailored_01", "tshirt_short_01", "pants_cotton_01", null]],
  ] as const)("%s 구간표 (MINIMAL): OUTER·TOP·BOTTOM·ACC", (band, expected) => {
    expect(ids(band, ["MINIMAL"])).toEqual(expected);
  });

  it("B4~B6 소품은 비운다 (item_id·name 모두 null)", () => {
    for (const band of ["B4", "B5", "B6"] as const) {
      expect(recommend({ band, styles: ["CASUAL"], clothes: DESIGN_CLOTHES }).outfit[3]).toEqual({
        slot: "ACC",
        item_id: null,
        name: null,
      });
    }
  });

  it.each([
    ["CASUAL", "padding_short_01"],
    ["STREET", "puffer_over_01"],
    ["SPORTY", "down_sport_01"],
  ] as const)("아우터는 첫 번째 선호 스타일(%s)을 따른다", (style, outer) => {
    expect(ids("B1", [style, "MINIMAL"])[0]).toBe(outer);
  });

  it("상의·하의·소품은 스타일과 상관없이 같다", () => {
    const rest = (styles: string[]) => ids("B2", styles).slice(1);
    expect(rest(["STREET"])).toEqual(rest(["SPORTY"]));
    expect(rest(["CASUAL", "MINIMAL"])).toEqual(rest(["MINIMAL"]));
  });

  it("첫 스타일의 아우터가 목록에 없으면 다음 선호 스타일로 넘어간다", () => {
    const noStreet = DESIGN_CLOTHES.filter((c) => c.style !== "STREET");
    expect(ids("B5", ["STREET", "SPORTY"], noStreet)[0]).toBe("windbreaker_basic_01");
  });

  it("선호 스타일이 없으면(시작 설정 전) MINIMAL·CASUAL·STREET·SPORTY 순으로 고른다", () => {
    expect(ids("B3", [])[0]).toBe("coat_wool_01");
    const noMinimal = DESIGN_CLOTHES.filter((c) => c.style !== "MINIMAL");
    expect(ids("B3", [], noMinimal)[0]).toBe("fleece_basic_01");
  });

  it("아우터 스타일이 4종 중 어디에도 없으면(데이터 실수) id 순 첫 번째 아우터를 고른다", () => {
    const odd: Cloth[] = [
      { id: "coat_odd_02", name: "이상한 코트 2", slot: "OUTER", style: "COMMON", bands: ["B3"] },
      { id: "coat_odd_01", name: "이상한 코트 1", slot: "OUTER", style: "COMMON", bands: ["B3"] },
      ...DESIGN_CLOTHES.filter((c) => c.slot !== "OUTER"),
    ];
    expect(ids("B3", ["MINIMAL"], odd)[0]).toBe("coat_odd_01");
  });

  it("맞는 아우터가 하나도 없으면 아우터도 비운다", () => {
    const noOuter = DESIGN_CLOTHES.filter((c) => c.slot !== "OUTER");
    expect(ids("B3", ["MINIMAL"], noOuter)[0]).toBeNull();
  });

  it("목록 순서와 상관없이 같은 결과 (DB에서 읽는 순서가 달라도)", () => {
    const reversed = [...DESIGN_CLOTHES].reverse();
    for (const band of ["B1", "B2", "B3", "B4", "B5", "B6"] as const) {
      expect(ids(band, ["STREET"], reversed)).toEqual(ids(band, ["STREET"]));
    }
  });

  it("같은 조건의 옷이 여럿이면 목록 순서와 상관없이 id 순 첫 번째", () => {
    const extra: Cloth[] = [
      { id: "knit_aaa_01", name: "다른 니트", slot: "TOP", style: "COMMON", bands: ["B3"] },
      { id: "coat_aaa_01", name: "다른 코트", slot: "OUTER", style: "MINIMAL", bands: ["B3"] },
    ];
    const forward = [...DESIGN_CLOTHES, ...extra];
    const backward = [...extra, ...DESIGN_CLOTHES].reverse();
    expect(ids("B3", ["MINIMAL"], forward).slice(0, 2)).toEqual(["coat_aaa_01", "knit_aaa_01"]);
    expect(ids("B3", ["MINIMAL"], backward)).toEqual(ids("B3", ["MINIMAL"], forward));
  });

  it("구간이 맞지 않는 옷은 고르지 않는다", () => {
    const outfit = recommend({ band: "B6", styles: ["MINIMAL"], clothes: DESIGN_CLOTHES }).outfit;
    for (const o of outfit) {
      if (o.item_id === null) continue;
      expect(DESIGN_CLOTHES.find((c) => c.id === o.item_id)?.bands).toContain("B6");
    }
  });
});

describe("recommend — 안내 문구", () => {
  it("B3는 API 명세 A4 예시 문구", () => {
    expect(recommend({ band: "B3", styles: ["MINIMAL"], clothes: DESIGN_CLOTHES }).message).toBe(
      "아침저녁으로 쌀쌀해요. 코트에 목도리를 챙겨요.",
    );
  });

  it("모든 구간에 빈 문구가 없고 서로 다르다", () => {
    const msgs = (["B1", "B2", "B3", "B4", "B5", "B6"] as const).map(
      (band) => recommend({ band, styles: [], clothes: DESIGN_CLOTHES }).message,
    );
    for (const m of msgs) expect(m.length).toBeGreaterThan(0);
    expect(new Set(msgs).size).toBe(6);
  });

  it("데이터 없음(NONE) 문구를 내보낸다", () => {
    expect(NO_DATA_MESSAGE.length).toBeGreaterThan(0);
  });
});
