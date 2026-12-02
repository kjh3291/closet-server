// 연구실 동기화 모듈 (담당: 서종혁) — 연구실 서버 값 가져오기와 전처리.
// 기준: 11/30 통합 설계 3.6 "연구실 데이터 전처리", FR-05. 함수 모양은 kjh3291/closet-project#7 합의안.
//
// DB 저장(fn_save_lab_readings)과 sync_status 기록은 C1 라우트(src/lib/jobs/sync-job.ts)가 한다.
// 연구실 조회(fetchLabLatest)는 연구실 응답 형식이 정해진 뒤 추가한다.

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
