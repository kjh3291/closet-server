// pointBalances: 페이지 크기 가정 없이 빈 페이지가 올 때까지 읽는다 / historyEntries: 숫자가 아니면 500
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { pointBalances } from "@/lib/points";
import { historyEntries, type LedgerRow } from "@/lib/point-history";
import { ApiError } from "@/lib/errors";

type Bal = { user_id: string; balance: number | string; today_collect: number | string };

/** max_rows를 흉내 내는 rpc: 요청한 range와 관계없이 한 번에 maxRows행까지만 준다 */
function fakeRpc(rows: Bal[], maxRows: number) {
  const calls: [number, number][] = [];
  const client = {
    rpc: () => {
      let rng: [number, number] = [0, rows.length];
      const q = {
        order: () => q,
        range: (a: number, b: number) => {
          rng = [a, b];
          calls.push(rng);
          return q;
        },
        then<A>(ok: (v: { data: unknown; error: unknown }) => A) {
          const end = Math.min(rng[1] + 1, rng[0] + maxRows);
          return Promise.resolve({ data: rows.slice(rng[0], end), error: null }).then(ok);
        },
      };
      return q;
    },
  };
  return { client: client as unknown as SupabaseClient, calls };
}

const users = (n: number): Bal[] =>
  Array.from({ length: n }, (_, i) => ({ user_id: `u${String(i).padStart(5, "0")}`, balance: i, today_collect: 0 }));

describe("pointBalances 페이지 읽기", () => {
  it("max_rows가 1000보다 작아도(500) 모든 사용자를 읽는다", async () => {
    const { client, calls } = fakeRpc(users(1203), 500);
    const m = await pointBalances(client, null);
    expect(m.size).toBe(1203);
    expect(m.get("u01202")?.balance).toBe(1202);
    expect(calls.map((c) => c[0])).toEqual([0, 500, 1000, 1203]);
  });

  it("기본 1000행 제한에서도 정확히 1000명일 때 빠짐없이 읽는다", async () => {
    const { client } = fakeRpc(users(1000), 1000);
    expect((await pointBalances(client, null)).size).toBe(1000);
  });

  it("잔액이 숫자가 아니면 500", async () => {
    const { client } = fakeRpc([{ user_id: "u1", balance: "abc", today_collect: 0 }], 1000);
    await expect(pointBalances(client, null)).rejects.toBeInstanceOf(ApiError);
  });
});

describe("historyEntries 숫자 검사", () => {
  const client = {} as SupabaseClient; // FEEDBACK만 쓰면 DB 조회가 없다
  const row = (over: Partial<LedgerRow>): LedgerRow => ({
    id: 1, amount: 20, reason: "FEEDBACK", ref_id: null, created_at: "2026-12-02T00:00:00Z", ...over,
  });

  it("정상 값은 숫자로 바꾼다", async () => {
    const [e] = await historyEntries(client, [row({ id: "7", amount: "20" })]);
    expect(e).toMatchObject({ id: 7, amount: 20, description: "체감 피드백" });
  });

  it.each([
    ["id null", { id: null as unknown as number }],
    ["amount 문자", { amount: "x" }],
    ["amount null", { amount: null as unknown as number }],
  ])("%s → 500", async (_n, over) => {
    await expect(historyEntries(client, [row(over)])).rejects.toMatchObject({ code: "INTERNAL" });
  });
});

describe("pointBalances 호출 수", () => {
  it("사용자를 지정하면 그 수만큼 받은 뒤 더 묻지 않는다", async () => {
    const { client, calls } = fakeRpc(users(3), 1000);
    const m = await pointBalances(client, ["u00000", "u00001", "u00002"]);
    expect(m.size).toBe(3);
    expect(calls.length).toBe(1);
  });
});
