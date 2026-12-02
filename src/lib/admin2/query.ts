// 관리자 API·정기 작업에서 같이 쓰는 DB 조회 도우미.
// supabase-js(PostgREST)는 한 번에 최대 1000행(Supabase 기본 max_rows)만 돌려주므로
// 전체를 모아야 하는 집계(B2·B4·B7 등)는 fetchAll로 나눠 읽는다.

import { ApiError } from "../errors";

type Result<T> = { data: T | null; error: unknown };

/** 조회 결과를 꺼낸다. DB 오류면 로그만 남기고 500 INTERNAL */
export function unwrap<T>(res: Result<T>, label: string): T {
  if (res.error) {
    console.error(`[${label}] DB 조회 실패`, res.error);
    throw new ApiError("INTERNAL");
  }
  if (res.data === null) {
    console.error(`[${label}] DB 결과가 비어 있음`);
    throw new ApiError("INTERNAL");
  }
  return res.data;
}

/** 오류만 확인한다(data가 null이어도 되는 쓰기·maybeSingle용) */
export function checkError(res: { error: unknown }, label: string): void {
  if (res.error) {
    console.error(`[${label}] DB 처리 실패`, res.error);
    throw new ApiError("INTERNAL");
  }
}

export const PAGE_SIZE = 1000;

/**
 * 페이지를 끝까지 읽어 합친다. page(from, to)는 반드시 고유한 열로 정렬한 쿼리에 .range(from, to)를 붙여 돌려준다.
 * (정렬이 없으면 페이지 사이에 행이 겹치거나 빠질 수 있다)
 */
export async function fetchAll<T>(
  page: (from: number, to: number) => PromiseLike<Result<T[]>>,
  label: string,
  pageSize: number = PAGE_SIZE,
): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const rows = unwrap(await page(from, from + pageSize - 1), label);
    out.push(...rows);
    if (rows.length < pageSize) return out;
  }
}

/** .in() 목록이 길면 URL이 너무 길어지므로 나눠서 묻는다 */
export function chunks<T>(items: readonly T[], size = 200): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** numeric·bigint 열은 문자열로 올 수 있어 숫자로 맞춘다. null은 그대로 */
export function num(v: unknown): number;
export function num(v: unknown, nullable: true): number | null;
export function num(v: unknown, nullable?: true): number | null {
  if (v === null || v === undefined) {
    if (nullable) return null;
    throw new ApiError("INTERNAL");
  }
  const n = Number(v);
  if (!Number.isFinite(n)) throw new ApiError("INTERNAL");
  return n;
}

/** 센서 id(S1, S2, …, S10)를 숫자 순서로 정렬한다. 문자열 정렬이면 S10이 S2보다 앞에 온다 */
export function compareSensorId(a: string, b: string): number {
  const na = Number(a.slice(1));
  const nb = Number(b.slice(1));
  return na !== nb ? na - nb : a.localeCompare(b);
}
