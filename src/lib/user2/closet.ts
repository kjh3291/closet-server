// A8 다음 수집 보상 계산 (라우트 파일은 정해진 이름만 내보낼 수 있어 따로 둔다)

export type NextMilestone = { collections: number; remaining: number } | null;

/**
 * 다음 보상: 아직 받지 않은 보상 의복 중, 지금까지의 수집 횟수보다 큰 가장 작은 기준.
 * 기준을 이미 넘었는데 못 받은 의복(데이터 사고)은 "다음"이 아니므로 건너뛴다.
 */
export function nextMilestone(count: number, milestones: number[], ownedMilestones: Set<number>): NextMilestone {
  const next = milestones
    .filter((m) => m > count && !ownedMilestones.has(m))
    .sort((a, b) => a - b)[0];
  return next === undefined ? null : { collections: next, remaining: next - count };
}
