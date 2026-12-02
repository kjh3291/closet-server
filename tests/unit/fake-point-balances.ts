// 가짜 DB용 fn_point_balances 흉내(20261203000100_point_balances.sql과 같은 규칙).
// point_ledger 행의 created_at을 한국 날짜로 바꿔 kst_day를 계산한다(실제 표에서는 생성 열).

type Row = Record<string, unknown>;

export type BalanceRow = { user_id: string; balance: number; today_collect: number };

function kstDay(createdAt: unknown): string {
  const t = new Date(String(createdAt)).getTime() + 9 * 60 * 60 * 1000;
  return new Date(t).toISOString().slice(0, 10);
}

export function fakePointBalances(ledger: readonly Row[], args: Record<string, unknown>): BalanceRow[] {
  const ids = args.p_user_ids as string[] | null | undefined;
  const day = (args.p_kst_day as string | null | undefined) ?? null;
  const out = new Map<string, BalanceRow>();
  for (const r of ledger) {
    const uid = String(r.user_id);
    if (ids && !ids.includes(uid)) continue;
    const row = out.get(uid) ?? { user_id: uid, balance: 0, today_collect: 0 };
    const amount = Number(r.amount);
    row.balance += amount;
    if (day !== null && r.reason === "COLLECT" && kstDay(r.created_at) === day) row.today_collect += amount;
    out.set(uid, row);
  }
  return [...out.values()].sort((a, b) => (a.user_id < b.user_id ? -1 : a.user_id > b.user_id ? 1 : 0));
}

/** supabase.rpc(...).order(...).range(...) 모양의 결과(then으로 기다린다) */
export function rpcResult(run: () => { data: unknown; error: unknown }) {
  let rng: [number, number] | null = null;
  const q = {
    order: () => q,
    range: (a: number, b: number) => {
      rng = [a, b];
      return q;
    },
    then<A, B = never>(ok?: ((v: { data: unknown; error: unknown }) => A) | null, fail?: ((e: unknown) => B) | null) {
      return Promise.resolve()
        .then(() => {
          const res = run();
          if (rng && Array.isArray(res.data)) return { ...res, data: res.data.slice(rng[0], rng[1] + 1) };
          return res;
        })
        .then(ok, fail);
    },
  };
  return q;
}
