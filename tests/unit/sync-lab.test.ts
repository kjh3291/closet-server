// src/sync 연구실 최신값 가져오기·변환 단위 테스트 (closet-server#34)
// 응답 형식: 경원님이 12/3 받은 연구실 최신값 API 실제 응답(sensor 15, mobile 행)
// 이 파일은 TZ=UTC에서 돌아야 의미가 있다(vitest.config.mts). 한국 시간 PC에서는 오프셋 없는 시각도
// 우연히 맞게 읽혀서, Vercel(UTC)에서만 9시간 어긋나는 결함이 보이지 않는다.

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LAB_TIMEOUT_MS, fetchLabLatest, parseLabLatest, preprocess } from "@/sync";
import { defaultSyncAdapter } from "@/lib/jobs/sync-adapter";

/** 경원님이 받은 실제 응답 행 */
const SAMPLE = {
  sensor: "sensor 15",
  latitude: 36.62974,
  longitude: 127.456406,
  temperature: 20,
  co2: 662,
  time: "Wed Dec 02 17:17:16 2026",
  fresh: false,
  mode: "mobile",
};

const row = (over: Record<string, unknown> = {}) => ({ ...SAMPLE, ...over });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("테스트 환경", () => {
  it("UTC에서 돈다 (한국 시간이면 오프셋 결함을 못 잡는다)", () => {
    expect(new Date(2026, 11, 2).getTimezoneOffset()).toBe(0);
  });
});

describe("parseLabLatest — 실제 응답 한 행", () => {
  it("sensor 15 → S15, 한국 시간 → +09:00, 기온·eCO2 그대로", () => {
    expect(parseLabLatest([SAMPLE])).toEqual({
      readings: [{ sensorId: "S15", temperatureC: 20, eco2Ppm: 662, measuredAt: "2026-12-02T17:17:16+09:00" }],
      skipped: 0,
    });
  });

  it("측정 시각은 2026-12-02T08:17:16Z(Unix 1796199436초)와 같은 순간이다", () => {
    const at = Date.parse(parseLabLatest([SAMPLE]).readings[0]!.measuredAt);
    expect(at).toBe(Date.parse("2026-12-02T08:17:16Z"));
    expect(at / 1000).toBe(1796199436);
  });

  it("날짜가 공백으로 채워진 표기(Dec  2)도 읽는다", () => {
    expect(parseLabLatest([row({ time: "Wed Dec  2 07:05:09 2026" })]).readings[0]!.measuredAt).toBe(
      "2026-12-02T07:05:09+09:00",
    );
  });

  it.each([["2026-12-02 17:17:16"], ["Mon Feb 30 10:00:00 2026"], ["Wed Dec 02 25:00:00 2026"], [""], [null], [1796199436]])(
    "읽을 수 없는 시각 %j 은 빈 문자열로 넘겨 전처리에서 오래된 값으로 버린다",
    (time) => {
      const { readings } = parseLabLatest([row({ time })]);
      expect(readings[0]!.measuredAt).toBe("");
      expect(preprocess(readings, new Date("2026-12-02T08:20:00Z")).dropped.stale).toBe(1);
    },
  );
});

describe("parseLabLatest — 센서 이름 → DB 센서 id", () => {
  it.each([
    ["sensor 15", "S15"],
    ["sensor 5", "S5"],
    ["sensor 05", "S5"],
    ["Sensor 34", "S34"],
    ["sensor15", "S15"],
  ])("%s → %s (앞자리 0 없이)", (sensor, id) => {
    expect(parseLabLatest([row({ sensor })]).readings[0]!.sensorId).toBe(id);
  });

  it("바꿀 수 없는 이름은 건너뛰고 건수를 센다", () => {
    const { readings, skipped } = parseLabLatest([row({ sensor: "gateway" }), row({ sensor: 15 }), row({ sensor: "sensor" }), row()]);
    expect(readings.map((r) => r.sensorId)).toEqual(["S15"]);
    expect(skipped).toBe(3);
  });
});

describe("parseLabLatest — 값 정리", () => {
  it.each([[412.5], [-1], ["662"], [null], [undefined]])("eCO2 %j 는 null (0 이상 정수만 쓴다)", (co2) => {
    expect(parseLabLatest([row({ co2 })]).readings[0]!.eco2Ppm).toBeNull();
  });

  it("eCO2 0은 그대로 (기온도 0이면 전처리가 읽기 실패로 거른다)", () => {
    expect(parseLabLatest([row({ co2: 0 })]).readings[0]!.eco2Ppm).toBe(0);
  });

  it("기온이 숫자가 아니면 NaN으로 넘겨 전처리에서 범위 밖으로 버린다", () => {
    const { readings } = parseLabLatest([row({ temperature: "20" }), row({ temperature: null })]);
    expect(readings.every((r) => Number.isNaN(r.temperatureC))).toBe(true);
  });

  it("영하 기온도 받은 값 그대로", () => {
    expect(parseLabLatest([row({ temperature: -3 })]).readings[0]!.temperatureC).toBe(-3);
  });
});

describe("parseLabLatest — direct·mobile", () => {
  it("direct 행을 앞으로 옮기고, 나머지 순서는 그대로 둔다", () => {
    const { readings } = parseLabLatest([
      row({ sensor: "sensor 1", mode: "mobile" }),
      row({ sensor: "sensor 2", mode: "direct" }),
      row({ sensor: "sensor 3", mode: "mobile" }),
      row({ sensor: "sensor 4", mode: "direct" }),
    ]);
    expect(readings.map((r) => r.sensorId)).toEqual(["S2", "S4", "S1", "S3"]);
  });

  it("같은 센서·같은 초에 둘 다 오면 전처리 뒤 direct 값만 남는다", () => {
    const { readings } = parseLabLatest([
      row({ mode: "mobile", temperature: 20 }),
      row({ mode: "direct", temperature: 21 }),
    ]);
    const out = preprocess(readings, new Date("2026-12-02T08:20:00Z"));
    expect(out.readings.map((r) => r.temperatureC)).toEqual([21]);
    expect(out.dropped.duplicate).toBe(1);
  });
});

describe("parseLabLatest — 응답 모양", () => {
  it("빈 배열은 빈 결과", () => {
    expect(parseLabLatest([])).toEqual({ readings: [], skipped: 0 });
  });

  it.each([[{ data: [SAMPLE] }], [null], ["[]"]])("배열이 아니면 던진다: %j", (body) => {
    expect(() => parseLabLatest(body)).toThrow("연구실 응답");
  });

  it("행이 객체가 아니면 건너뛴다", () => {
    expect(parseLabLatest([null, "x", SAMPLE])).toMatchObject({ skipped: 2 });
  });
});

describe("fetchLabLatest", () => {
  const URL_ = "https://lab.example/latest";

  it("GET으로 받아 변환하고, 건너뛴 행은 경고로 남긴다", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchFn = vi.fn(async () => new Response(JSON.stringify([SAMPLE, row({ sensor: "gateway" })]), { status: 200 }));
    const readings = await fetchLabLatest({ url: URL_, fetchFn });
    expect(readings).toEqual([{ sensorId: "S15", temperatureC: 20, eco2Ppm: 662, measuredAt: "2026-12-02T17:17:16+09:00" }]);
    expect(fetchFn).toHaveBeenCalledWith(URL_, expect.objectContaining({ method: "GET" }));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("1건"));
  });

  it("200이 아니면 상태 코드를 적어 던진다", async () => {
    const fetchFn = async () => new Response("busy", { status: 503 });
    await expect(fetchLabLatest({ url: URL_, fetchFn })).rejects.toThrow("연구실 API 503");
  });

  it("JSON이 아니면 던진다", async () => {
    const fetchFn = async () => new Response("<html>", { status: 200 });
    await expect(fetchLabLatest({ url: URL_, fetchFn })).rejects.toThrow("연구실 응답");
  });

  it("기본 타임아웃은 정기 작업 제한(30초)보다 짧다", () => {
    expect(LAB_TIMEOUT_MS).toBeLessThan(30_000);
  });

  it("응답이 없으면 타임아웃에 끊고 던진다", async () => {
    const fetchFn = (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
      });
    const started = Date.now();
    await expect(fetchLabLatest({ url: URL_, fetchFn, timeoutMs: 50 })).rejects.toThrow("응답이 없습니다");
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("연결 실패도 던진다", async () => {
    const fetchFn = async () => {
      throw new TypeError("fetch failed");
    };
    await expect(fetchLabLatest({ url: URL_, fetchFn })).rejects.toThrow("연구실 API 연결 실패");
  });

  it("주소 형식이 틀리면 주소를 빼고 알린다", async () => {
    await expect(fetchLabLatest({ url: "lab.example/latest?key=SECRET" })).rejects.toThrow(
      /^연구실 주소 형식이 올바르지 않습니다 \(LAB_API_BASE_URL\)$/,
    );
  });

  it("연결 실패 문구에 주소를 넣지 않는다", async () => {
    // fetch는 계정이 든 주소를 거절하면서 주소 전체를 오류 문구에 넣는다
    await expect(fetchLabLatest({ url: "https://user:SECRET@lab.example/latest" })).rejects.toThrow(/^연구실 API 연결 실패$/);
  });

  it("본문을 받다가 시간이 넘으면 JSON 오류가 아니라 응답 없음으로 던진다", async () => {
    const server = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.write("["); // 본문을 끝내지 않는다
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      await expect(fetchLabLatest({ url, timeoutMs: 300 })).rejects.toThrow("연구실 API 응답이 없습니다 (0.3초)");
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});

describe("defaultSyncAdapter (C1이 쓰는 어댑터)", () => {
  it("전처리는 src/sync의 preprocess를 그대로 쓴다 (오래된 값·중복을 거른다)", () => {
    expect(defaultSyncAdapter.preprocess).toBe(preprocess);
    const now = new Date("2026-12-02T08:20:00Z");
    const { readings } = parseLabLatest([SAMPLE, SAMPLE, row({ sensor: "sensor 1", time: "Wed Dec 02 05:00:00 2026" })]);
    expect(defaultSyncAdapter.preprocess(readings, now).dropped).toEqual({ stale: 1, duplicate: 1, zero: 0, out_of_range: 0 });
  });

  it("LAB_API_BASE_URL 주소로 가져와 변환한다", async () => {
    vi.stubEnv("SUPABASE_URL", "https://db.example");
    vi.stubEnv("SUPABASE_SECRET_KEY", "secret");
    vi.stubEnv("JOB_SECRET", "job");
    vi.stubEnv("LAB_API_BASE_URL", URL_FOR_ADAPTER);
    const fetchFn = vi.fn(async () => new Response(JSON.stringify([SAMPLE]), { status: 200 }));
    vi.stubGlobal("fetch", fetchFn);
    expect(await defaultSyncAdapter.fetchLabLatest()).toEqual([
      { sensorId: "S15", temperatureC: 20, eco2Ppm: 662, measuredAt: "2026-12-02T17:17:16+09:00" },
    ]);
    expect(fetchFn).toHaveBeenCalledWith(URL_FOR_ADAPTER, expect.anything());
  });

  it("LAB_API_BASE_URL이 없으면 '설정 안 됨'으로 던진다", async () => {
    vi.stubEnv("SUPABASE_URL", "https://db.example");
    vi.stubEnv("SUPABASE_SECRET_KEY", "secret");
    vi.stubEnv("JOB_SECRET", "job");
    vi.stubEnv("LAB_API_BASE_URL", "");
    await expect(defaultSyncAdapter.fetchLabLatest()).rejects.toThrow("LAB_API_BASE_URL");
  });
});

const URL_FOR_ADAPTER = "https://lab.example/sensor/latest";
