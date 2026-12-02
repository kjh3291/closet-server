// ⚠️ 임시 구현 — 연구실 데이터 가져오기·전처리는 src/sync (담당: 서종혁)가 맡는다.
// 함수 모양 제안: kjh3291/closet-project#7. 그쪽 코드가 들어오면 defaultSyncAdapter만 그쪽 함수로 바꾼다.
// C1 라우트는 이 파일의 SyncAdapter 타입과 defaultSyncAdapter만 부르므로 교체 지점은 여기 하나다.

import { env } from "../env";

/** 연구실 센서 한 건 (#7 제안 모양) */
export type LabReading = {
  sensorId: string;
  temperatureC: number;
  eco2Ppm: number | null;
  /** ISO 8601 */
  measuredAt: string;
};

/** 전처리에서 버린 건수 (openapi Dropped) */
export type Dropped = { stale: number; duplicate: number; zero: number; out_of_range: number };

export type SyncAdapter = {
  /** 연구실 API에서 센서별 최신값을 가져온다. 실패하면 던진다 */
  fetchLabLatest(): Promise<LabReading[]>;
  /** 오래된 값·중복·0값·범위 밖 값을 걸러 낸다 */
  preprocess(raw: LabReading[], now: Date): { readings: LabReading[]; dropped: Dropped };
};

export class SyncNotConfiguredError extends Error {
  constructor() {
    super("연구실 동기화가 설정되지 않았습니다 (LAB_API_BASE_URL 없음)");
    this.name = "SyncNotConfiguredError";
  }
}

/**
 * 임시 기본 어댑터. 연구실 응답 형식이 아직 정해지지 않아 실제로 가져오지 않는다.
 * LAB_API_BASE_URL이 없으면 "설정 안 됨"으로 던지고, 있어도 아직 구현이 없다고 던진다.
 * → C1은 매번 실패로 기록된다(sync_status.last_error). 조용히 성공한 척하지 않기 위해서다.
 */
export const defaultSyncAdapter: SyncAdapter = {
  async fetchLabLatest() {
    if (env().LAB_API_BASE_URL === undefined) throw new SyncNotConfiguredError();
    throw new Error("연구실 데이터 가져오기가 아직 구현되지 않았습니다 (src/sync 담당 코드 대기)");
  },
  preprocess(raw) {
    return { readings: raw, dropped: { stale: 0, duplicate: 0, zero: 0, out_of_range: 0 } };
  },
};
