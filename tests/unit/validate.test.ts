import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/errors";
import {
  collectionBody,
  parse,
  parseBody,
  parseQuery,
  pointsQuery,
  profileBody,
  recommendationQuery,
  requestBody,
  requestIdPath,
  requestRulePatchBody,
  rewardPatchBody,
  statsQuery,
  wearingBody,
} from "@/lib/validate";

const ok = (schema: Parameters<typeof parse>[0], v: unknown) => schema.safeParse(v).success;

const collection = {
  request_id: "3f1c2b8e-4a5d-4e6f-9a7b-8c9d0e1f2a3b",
  sensor_id: "S12",
  temperature_c: 3.12,
  eco2_ppm: 612,
  measured_at: "2026-12-03T00:12:30Z",
  rssi: -67,
};

describe("A6 수집", () => {
  it("정상 요청을 받고 lab_sent 같은 모르는 필드는 버린다", () => {
    const out = parse(collectionBody, { ...collection, lab_sent: true, extra: 1 });
    expect(out).toEqual(collection);
    expect("lab_sent" in out).toBe(false);
  });

  it("필수 필드가 빠지면 400 INVALID_FIELD", () => {
    for (const key of Object.keys(collection)) {
      const body: Record<string, unknown> = { ...collection };
      delete body[key];
      try {
        parse(collectionBody, body);
        expect.unreachable();
      } catch (e) {
        expect((e as ApiError).code).toBe("INVALID_FIELD");
        expect((e as ApiError).message).toContain(key);
      }
    }
  });

  it("rssi: 0까지 형식 통과, 양수는 INVALID_FIELD, -80 미만은 형식 통과(8단계 WEAK_SIGNAL로 거른다)", () => {
    expect(ok(collectionBody, { ...collection, rssi: 0 })).toBe(true);
    expect(ok(collectionBody, { ...collection, rssi: 1 })).toBe(false);
    expect(ok(collectionBody, { ...collection, rssi: -81 })).toBe(true);
    expect(ok(collectionBody, { ...collection, rssi: -67.5 })).toBe(false);
  });

  it("eco2_ppm: 0 통과, 음수·소수 거절", () => {
    expect(ok(collectionBody, { ...collection, eco2_ppm: 0 })).toBe(true);
    expect(ok(collectionBody, { ...collection, eco2_ppm: -1 })).toBe(false);
    expect(ok(collectionBody, { ...collection, eco2_ppm: 1.5 })).toBe(false);
  });

  it("기온: 범위 밖도 형식은 통과(6단계 OUT_OF_RANGE로 거른다), 문자열은 거절", () => {
    expect(ok(collectionBody, { ...collection, temperature_c: -30 })).toBe(true);
    expect(ok(collectionBody, { ...collection, temperature_c: 50 })).toBe(true);
    expect(ok(collectionBody, { ...collection, temperature_c: 50.01 })).toBe(true);
    expect(ok(collectionBody, { ...collection, temperature_c: "3.1" })).toBe(false);
  });

  it("request_id·measured_at 형식", () => {
    expect(ok(collectionBody, { ...collection, request_id: "not-a-uuid" })).toBe(false);
    expect(ok(collectionBody, { ...collection, measured_at: "2026-12-03 00:12:30" })).toBe(false);
    expect(ok(collectionBody, { ...collection, measured_at: "2026-12-03T09:12:30+09:00" })).toBe(true);
    expect(ok(collectionBody, { ...collection, sensor_id: "" })).toBe(false);
  });
});

describe("A2 프로필", () => {
  it("styles 1~3개, 중복 없음", () => {
    expect(ok(profileBody, { bmi_band: "THIN", styles: ["CASUAL"] })).toBe(true);
    expect(ok(profileBody, { bmi_band: "THIN", styles: ["CASUAL", "MINIMAL", "STREET"] })).toBe(true);
    expect(ok(profileBody, { bmi_band: "THIN", styles: [] })).toBe(false);
    expect(ok(profileBody, { bmi_band: "THIN", styles: ["CASUAL", "MINIMAL", "STREET", "SPORTY"] })).toBe(false);
    expect(ok(profileBody, { bmi_band: "THIN", styles: ["CASUAL", "CASUAL"] })).toBe(false);
    expect(ok(profileBody, { bmi_band: "THIN", styles: ["COMMON"] })).toBe(false);
    expect(ok(profileBody, { bmi_band: null, styles: ["CASUAL"] })).toBe(false);
  });
});

describe("A14 맞춤 요청", () => {
  const base = { request_id: collection.request_id, request_type: "COLD_SENSITIVE" };
  it("message 100자까지, 101자는 거절, 생략 가능", () => {
    expect(ok(requestBody, base)).toBe(true);
    expect(ok(requestBody, { ...base, message: "가".repeat(100) })).toBe(true);
    expect(ok(requestBody, { ...base, message: "가".repeat(101) })).toBe(false);
  });
  it("이모지는 DB char_length처럼 1자로 센다", () => {
    expect(ok(requestBody, { ...base, message: "😀".repeat(100) })).toBe(true);
    expect(ok(requestBody, { ...base, message: "😀".repeat(101) })).toBe(false);
  });
  it("모르는 종류는 거절", () => {
    expect(ok(requestBody, { ...base, request_type: "WINDY" })).toBe(false);
  });
});

describe("기타 스키마", () => {
  it("A9 item_id는 null 가능하지만 빠지면 안 된다", () => {
    expect(ok(wearingBody, { slot: "OUTER", item_id: null })).toBe(true);
    expect(ok(wearingBody, { slot: "OUTER" })).toBe(false);
  });
  it("B6·B9는 바꿀 항목이 1개 이상", () => {
    expect(ok(rewardPatchBody, {})).toBe(false);
    expect(ok(rewardPatchBody, { stock: 0 })).toBe(true);
    expect(ok(requestRulePatchBody, {})).toBe(false);
    expect(ok(requestRulePatchBody, { delta_c: -0.5 })).toBe(true);
    expect(ok(requestRulePatchBody, { delta_c: 0.3 })).toBe(false);
    expect(ok(requestRulePatchBody, { delta_c: 1.5 })).toBe(false);
  });
  it("B7 from ≤ to", () => {
    expect(ok(statsQuery, { from: "2026-12-01", to: "2026-12-07" })).toBe(true);
    expect(ok(statsQuery, { from: "2026-12-08", to: "2026-12-07" })).toBe(false);
  });
  it("B11 id는 양의 정수 문자열", () => {
    expect(parse(requestIdPath, { id: "57" })).toEqual({ id: 57 });
    expect(ok(requestIdPath, { id: "0" })).toBe(false);
    expect(ok(requestIdPath, { id: "abc" })).toBe(false);
  });
});

describe("쿼리·본문 도우미", () => {
  it("A10 limit 기본 50, 최대 200", () => {
    expect(parseQuery(new Request("http://x/v1/points"), pointsQuery)).toEqual({ limit: 50 });
    expect(parseQuery(new Request("http://x/v1/points?limit=200"), pointsQuery)).toEqual({ limit: 200 });
    expect(() => parseQuery(new Request("http://x/v1/points?limit=201"), pointsQuery)).toThrow(ApiError);
  });
  it("A4 lat·lng는 함께, 둘 다 없으면 통과", () => {
    expect(parseQuery(new Request("http://x/r"), recommendationQuery)).toEqual({});
    expect(parseQuery(new Request("http://x/r?lat=36.6283&lng=127.4562"), recommendationQuery)).toEqual({
      lat: 36.6283,
      lng: 127.4562,
    });
    expect(() => parseQuery(new Request("http://x/r?lat=36.6"), recommendationQuery)).toThrow(ApiError);
    expect(() => parseQuery(new Request("http://x/r?lat=abc&lng=1"), recommendationQuery)).toThrow(ApiError);
  });
  it("JSON이 아닌 본문은 400 INVALID_FIELD", async () => {
    const r = new Request("http://x", { method: "POST", body: "{not json" });
    await expect(parseBody(r, profileBody)).rejects.toMatchObject({ code: "INVALID_FIELD", status: 400 });
  });
});
