// 숫자 반올림 공용 함수. 추천 모듈(src/recommend)은 같은 규칙을 안에 따로 두고 내보내지 않는다.

/** 소수 둘째 자리 반올림(0에서 먼 쪽, Postgres round와 같음). -0은 0으로 */
export function round2(x: number): number {
  const r = (Math.sign(x) * Math.round(Math.abs(x) * 100 + 1e-9)) / 100;
  return r === 0 ? 0 : r;
}
