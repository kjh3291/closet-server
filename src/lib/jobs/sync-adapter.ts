// C1 라우트가 쓰는 연구실 동기화 어댑터. 가져오기·전처리는 src/sync (담당: 서종혁), 저장·기록은 sync-job.ts.
// C1 라우트는 이 파일의 SyncAdapter 타입과 defaultSyncAdapter만 부른다. 테스트는 가짜 어댑터를 넣는다.

import { fetchLabLatest, preprocess, type Dropped, type LabReading } from "@/sync";
import { env } from "../env";

export type { Dropped, LabReading };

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
 * 기본 어댑터. LAB_API_BASE_URL(연구실 최신값 조회 주소 전체)에서 가져와 src/sync로 변환·전처리한다.
 * 주소가 없으면 "설정 안 됨"으로 던져 C1이 실패로 기록된다(조용히 성공한 척하지 않는다).
 */
export const defaultSyncAdapter: SyncAdapter = {
  async fetchLabLatest() {
    const url = env().LAB_API_BASE_URL;
    if (url === undefined) throw new SyncNotConfiguredError();
    return fetchLabLatest({ url });
  },
  preprocess,
};
