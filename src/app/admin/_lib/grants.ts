// M3 운영자 지급 입력 검사 (#47, B12·B13). 화면과 테스트가 함께 쓴다.

import { parseIntField } from "./format";

/** 입력값 검사(명세: amount 1~10000, note 1~100자, 쿠폰은 품목 필수). 통과하면 null, 아니면 안내 문구 */
export function grantError(kind: "points" | "coupon", amount: string, rewardId: string, note: string): string | null {
  if (kind === "points") {
    const n = parseIntField(amount);
    if (n === null || n < 1 || n > 10000) return "지급 포인트는 1~10,000 사이 정수로 입력해 주세요";
  } else if (parseIntField(rewardId) === null) {
    return "지급할 쿠폰 품목을 골라 주세요";
  }
  const trimmed = note.trim();
  if (trimmed.length < 1 || trimmed.length > 100) return "사유를 1~100자로 적어 주세요 (사용자 포인트 내역에도 보여요)";
  return null;
}
