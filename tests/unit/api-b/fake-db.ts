// 테스트용 가짜 supabase 클라이언트. 메모리의 표에 eq·in·gte·order·limit·range를 실제로 적용한다.
// 열 선택(select의 열 목록)은 무시하고 행 전체를 돌려준다 — 라우트가 필요한 필드만 골라 내보내는지 확인할 수 있다.

import { fakePointBalances, rpcResult } from "../fake-point-balances";

type Row = Record<string, unknown>;
type Filter = (r: Row) => boolean;

export type Call = { table: string; op: string };

export class FakeDb {
  tables: Record<string, Row[]>;
  calls: Call[] = [];
  /** 이 표를 조회하면 오류를 돌려준다 */
  failOn = new Set<string>();
  /** PostgREST max_rows 흉내: 한 번에 돌려주는 최대 행 수 (null이면 제한 없음) */
  maxRows: number | null = null;

  constructor(tables: Record<string, Row[]> = {}) {
    this.tables = tables;
  }

  from(table: string) {
    return new Query(this, table);
  }

  /** fn_point_balances만 흉내 낸다(point_ledger에서 계산). failOn에 "point_ledger"가 있으면 오류 */
  rpc(name: string, args: Record<string, unknown>) {
    return rpcResult(() => {
      this.calls.push({ table: `rpc:${name}`, op: "select" });
      if (name !== "fn_point_balances") return { data: null, error: { message: `rpc 없음: ${name}` } };
      if (this.failOn.has("point_ledger")) return { data: null, error: { message: "boom" } };
      return { data: fakePointBalances(this.tables.point_ledger ?? [], args), error: null };
    });
  }

  callsTo(table: string): number {
    return this.calls.filter((c) => c.table === table).length;
  }
}

class Query implements PromiseLike<{ data: unknown; error: unknown; count: number | null }> {
  private filters: Filter[] = [];
  private orders: { col: string; asc: boolean }[] = [];
  private lim: number | null = null;
  private rng: [number, number] | null = null;
  private op: "select" | "delete" | "upsert" = "select";
  private head = false;
  private wantCount = false;
  private single = false;
  private payload: Row | null = null;
  private conflict: string[] = [];

  constructor(
    private readonly fake: FakeDb,
    private readonly table: string,
  ) {}

  select(_cols?: string, opts?: { count?: string; head?: boolean }) {
    this.wantCount = opts?.count !== undefined;
    this.head = opts?.head === true;
    return this;
  }
  delete() {
    this.op = "delete";
    return this;
  }
  upsert(row: Row, opts?: { onConflict?: string }) {
    this.op = "upsert";
    this.payload = row;
    this.conflict = (opts?.onConflict ?? "").split(",").filter(Boolean);
    return this;
  }
  eq(col: string, v: unknown) {
    this.filters.push((r) => r[col] === v);
    return this;
  }
  in(col: string, vs: unknown[]) {
    this.filters.push((r) => vs.includes(r[col]));
    return this;
  }
  gte(col: string, v: string) {
    this.filters.push((r) => String(r[col]) >= v);
    return this;
  }
  order(col: string, opts?: { ascending?: boolean }) {
    this.orders.push({ col, asc: opts?.ascending !== false });
    return this;
  }
  limit(n: number) {
    this.lim = n;
    return this;
  }
  range(a: number, b: number) {
    this.rng = [a, b];
    return this;
  }
  maybeSingle() {
    this.single = true;
    return this;
  }

  private run(): { data: unknown; error: unknown; count: number | null } {
    this.fake.calls.push({ table: this.table, op: this.op });
    if (this.fake.failOn.has(this.table)) return { data: null, error: { message: "boom" }, count: null };
    const all = (this.fake.tables[this.table] ??= []);
    if (this.op === "upsert") {
      const p = this.payload!;
      const i = all.findIndex((r) => this.conflict.every((k) => r[k] === p[k]));
      if (i >= 0) all[i] = { ...p };
      else all.push({ ...p });
      return { data: null, error: null, count: null };
    }
    const hit = all.filter((r) => this.filters.every((f) => f(r)));
    if (this.op === "delete") {
      this.fake.tables[this.table] = all.filter((r) => !hit.includes(r));
      return { data: null, error: null, count: null };
    }
    let rows = [...hit];
    for (const o of [...this.orders].reverse()) {
      rows.sort((x, y) => {
        const a = x[o.col] as string | number;
        const b = y[o.col] as string | number;
        const c = a < b ? -1 : a > b ? 1 : 0;
        return o.asc ? c : -c;
      });
    }
    if (this.rng) rows = rows.slice(this.rng[0], this.rng[1] + 1);
    if (this.lim !== null) rows = rows.slice(0, this.lim);
    if (this.fake.maxRows !== null) rows = rows.slice(0, this.fake.maxRows);
    const count = this.wantCount ? hit.length : null;
    if (this.head) return { data: null, error: null, count };
    if (this.single) return { data: rows[0] ?? null, error: null, count };
    return { data: rows, error: null, count };
  }

  then<A = { data: unknown; error: unknown; count: number | null }, B = never>(
    ok?: ((v: { data: unknown; error: unknown; count: number | null }) => A | PromiseLike<A>) | null,
    fail?: ((e: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    return Promise.resolve(this.run()).then(ok, fail);
  }
}
