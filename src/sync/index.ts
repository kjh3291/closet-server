// 연구실 동기화 모듈 (담당: 서종혁) — 연구실 서버 값 가져오기와 전처리.
// 기준: 11/30 통합 설계 3.6 "연구실 데이터 전처리", FR-05. 함수 모양은 kjh3291/closet-project#7 합의안.
//
// DB 저장(fn_save_lab_readings)과 sync_status 기록은 C1 라우트(src/lib/jobs/sync-job.ts)가 한다.
// 연구실 응답 형식: 12/3 경원님이 받은 최신값 API 실제 응답 (센서 공용 API v4). closet-server#34
//   [{ "sensor": "sensor 15", "temperature": 20, "co2": 662, "time": "Wed Dec 02 17:17:16 2026", "mode": "mobile", ... }]
//   · temperature는 정수(소수점 이하 버림, 설계 3.6), time은 표기 없는 한국 시간

/** 연구실 센서 측정값 한 건 */
export type LabReading = {
  sensorId: string;
  temperatureC: number;
  eco2Ppm: number | null;
  /** ISO 8601 */
  measuredAt: string;
};

/** 전처리에서 버린 건수 (openapi Dropped) */
export type Dropped = { stale: number; duplicate: number; zero: number; out_of_range: number };

/** 설계 3.6: 기온 허용 범위 (앱 수집 검증 6단계와 같다) */
const TEMP_MIN = -30;
const TEMP_MAX = 50;
/** 설계 1.4 유효 데이터: 측정 후 1시간 이내 */
const MAX_AGE_MS = 60 * 60 * 1000;
/** 앱 수집 검증 7단계와 같은 미래 허용치(1분). 기기 시계 차이만 받아 준다 */
const MAX_FUTURE_MS = 60 * 1000;

/**
 * 연구실 값에서 추천에 쓸 수 없는 값을 걸러 내고 사유별 건수를 센다.
 * 한 건은 한 사유로만 세며, 0값 → 범위 밖 → 오래된 값 → 중복 순서로 판정한다.
 * - 0값: 기온과 eCO2가 모두 0 (센서 읽기 실패). eCO2가 없으면(null) 실패인지 알 수 없어 남긴다
 * - 범위 밖: -30.00~50.00℃ 밖이거나 숫자가 아닌 기온
 * - 오래된 값: 측정 후 1시간 초과, 1분 넘게 미래, 읽을 수 없는 측정 시각
 * - 중복: 같은 센서·같은 측정 시각(표기가 달라도 같은 순간이면 같다). 처음 것만 남긴다
 * 남은 값은 입력 순서를 유지하고, 입력 배열은 바꾸지 않는다.
 */
export function preprocess(raw: readonly LabReading[], now: Date): { readings: LabReading[]; dropped: Dropped } {
  const dropped: Dropped = { stale: 0, duplicate: 0, zero: 0, out_of_range: 0 };
  const readings: LabReading[] = [];
  const seen = new Set<string>();
  const nowMs = now.getTime();

  for (const r of raw) {
    if (r.temperatureC === 0 && r.eco2Ppm === 0) {
      dropped.zero += 1;
      continue;
    }
    if (!Number.isFinite(r.temperatureC) || r.temperatureC < TEMP_MIN || r.temperatureC > TEMP_MAX) {
      dropped.out_of_range += 1;
      continue;
    }
    const measuredMs = new Date(r.measuredAt).getTime();
    if (Number.isNaN(measuredMs) || nowMs - measuredMs > MAX_AGE_MS || measuredMs - nowMs > MAX_FUTURE_MS) {
      dropped.stale += 1;
      continue;
    }
    const key = `${r.sensorId}\u0000${measuredMs}`;
    if (seen.has(key)) {
      dropped.duplicate += 1;
      continue;
    }
    seen.add(key);
    readings.push(r);
  }

  return { readings, dropped };
}

/** 연구실 최신값 조회 타임아웃. 정기 작업 호출 제한(30초) 안에 DB 저장까지 끝나야 한다 */
export const LAB_TIMEOUT_MS = 10_000;

const MONTHS: Readonly<Record<string, string>> = {
  Jan: "01", Feb: "02", Mar: "03", Apr: "04", May: "05", Jun: "06",
  Jul: "07", Aug: "08", Sep: "09", Oct: "10", Nov: "11", Dec: "12",
};
/** "Wed Dec 02 17:17:16 2026" — 날짜는 0 또는 공백으로 채워진다(C asctime 형식). 요일은 보지 않는다 */
const LAB_TIME = /^[A-Z][a-z]{2} ([A-Z][a-z]{2}) {1,2}(\d{1,2}) (\d{2}):(\d{2}):(\d{2}) (\d{4})$/;
/** "sensor 15" → 15. 대소문자·공백 차이는 받아 준다 */
const SENSOR_NAME = /^sensor ?(\d{1,3})$/i;

/**
 * 연구실 시각(한국 시간, 표기 없음)을 +09:00을 붙인 ISO 문자열로 바꾼다. 읽을 수 없으면 "".
 * 오프셋 없이 넘기면 UTC 서버(Vercel)에서 9시간 미래 값이 되어 전처리가 전부 오래된 값으로 버린다.
 */
function labTimeToIso(v: unknown): string {
  if (typeof v !== "string") return "";
  const m = LAB_TIME.exec(v.trim());
  const month = m ? MONTHS[m[1]!] : undefined;
  if (!m || !month) return "";
  const iso = `${m[6]}-${month}-${m[2]!.padStart(2, "0")}T${m[3]}:${m[4]}:${m[5]}+09:00`;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "";
  // 2월 30일처럼 없는 날짜는 다음 달로 넘겨 계산될 수 있으므로, 한국 시간으로 되돌려 같은지 본다
  const back = new Date(ms + 9 * 60 * 60 * 1000).toISOString().slice(0, 19);
  return back === iso.slice(0, 19) ? iso : "";
}

/**
 * 연구실 최신값 응답을 LabReading 목록으로 바꾼다. 거르기는 preprocess가 한다.
 * - 센서 이름 "sensor 15"·"sensor 05" → "S15"·"S5" (앞자리 0 없이). 읽을 수 없는 이름·객체가 아닌 행은 건너뛰고 skipped로 센다
 * - 시각 → +09:00 ISO. 읽을 수 없으면 "" (preprocess가 오래된 값으로 센다)
 * - 기온: 숫자가 아니면 NaN (preprocess가 범위 밖으로 센다)
 * - eCO2: 0 이상 정수가 아니면 null. 한 건이라도 소수·음수면 DB 묶음 저장 전체가 실패하기 때문이다
 * - 같은 센서·같은 시각이면 direct 값을 남기도록 direct 행을 앞으로 옮긴다 (preprocess는 처음 것만 남긴다)
 */
export function parseLabLatest(body: unknown): { readings: LabReading[]; skipped: number } {
  if (!Array.isArray(body)) throw new Error("연구실 응답이 배열이 아닙니다");
  const direct: LabReading[] = [];
  const others: LabReading[] = [];
  let skipped = 0;

  for (const row of body as unknown[]) {
    if (row === null || typeof row !== "object") {
      skipped += 1;
      continue;
    }
    const r = row as Record<string, unknown>;
    const name = typeof r.sensor === "string" ? SENSOR_NAME.exec(r.sensor.trim()) : null;
    if (!name) {
      skipped += 1;
      continue;
    }
    const co2 = r.co2;
    const reading: LabReading = {
      sensorId: `S${Number(name[1])}`,
      temperatureC: typeof r.temperature === "number" ? r.temperature : Number.NaN,
      eco2Ppm: typeof co2 === "number" && Number.isInteger(co2) && co2 >= 0 ? co2 : null,
      measuredAt: labTimeToIso(r.time),
    };
    (r.mode === "direct" ? direct : others).push(reading);
  }

  return { readings: [...direct, ...others], skipped };
}

function isTimeout(err: unknown): boolean {
  const name = (err as { name?: unknown } | null)?.name;
  return name === "TimeoutError" || name === "AbortError";
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * 연구실 최신값을 가져와 LabReading 목록으로 바꾼다. 실패하면 던진다(C1이 sync_status에 기록).
 * 오류 문구는 관리자 화면에 보이므로 주소·키를 넣지 않는다.
 * 인증 방식은 연구실 답을 받은 뒤 정한다(지금 응답 예시는 인증 없이 받았다).
 */
export async function fetchLabLatest(opts: { url: string; fetchFn?: FetchLike; timeoutMs?: number }): Promise<LabReading[]> {
  const { url, fetchFn = fetch, timeoutMs = LAB_TIMEOUT_MS } = opts;
  if (!URL.canParse(url)) throw new Error("연구실 주소 형식이 올바르지 않습니다 (LAB_API_BASE_URL)");
  const noResponse = `연구실 API 응답이 없습니다 (${timeoutMs / 1000}초)`;

  let res: Response;
  try {
    res = await fetchFn(url, {
      method: "GET",
      headers: { accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    // fetch의 오류 문구에는 주소가 들어갈 수 있어 옮기지 않는다
    throw new Error(isTimeout(err) ? noResponse : "연구실 API 연결 실패");
  }
  if (!res.ok) throw new Error(`연구실 API ${res.status}`);

  let body: unknown;
  try {
    body = await res.json();
  } catch (err) {
    // 타임아웃은 본문을 받는 중에도 걸린다
    throw new Error(isTimeout(err) ? noResponse : "연구실 응답이 JSON이 아닙니다");
  }

  const { readings, skipped } = parseLabLatest(body);
  if (skipped > 0) console.warn(`[C1] 센서 이름을 읽을 수 없는 연구실 응답 ${skipped}건을 건너뜀`);
  return readings;
}
