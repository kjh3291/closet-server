// 시험용 메모리 DB: supabase-js 쿼리 빌더 중 이 라우트들이 쓰는 부분만 흉내 낸다. 네트워크에 나가지 않는다.
// 지원: select(열, {count, head}) / insert / update(patch, {count}) / upsert(rows, {onConflict, ignoreDuplicates})
//       eq·neq·in·gte·gt·lt·lte / order / range / limit / single / maybeSingle, rpc, auth.getUser

import type { SupabaseClient } from "@supabase/supabase-js";
import { fakePointBalances, rpcResult } from "../fake-point-balances";

type Row = Record<string, unknown>;
type Filter = (r: Row) => boolean;
type Op = "select" | "insert" | "update" | "upsert";

export type Call = { table: string; op: Op; filters: string[]; payload?: unknown; options?: unknown };

export type FakeDb = {
  tables: Record<string, Row[]>;
  calls: Call[];
  client: SupabaseClient;
  rpc: (name: string, args: Record<string, unknown>) => { data: unknown; error: unknown };
  getUser: (jwt: string) => { data: { user: unknown }; error: unknown };
  /** 이 (표, 동작)에서 DB 오류를 낸다 */
  failOn: { table: string; op: Op } | null;
};

/** PostgREST는 값을 문자열로 보내 DB가 형을 맞추므로 "1"과 1은 같다 */
const same = (a: unknown, b: unknown) => a !== null && a !== undefined && String(a) === String(b);

/** 자동 증가 id가 있는 표 */
const IDENTITY: Record<string, string> = { rewards: "id", point_ledger: "id", user_requests: "id" };

export function createFakeDb(tables: Record<string, Row[]> = {}): FakeDb {
  const fake: FakeDb = {
    tables,
    calls: [],
    client: null as unknown as SupabaseClient,
    rpc: () => ({ data: null, error: { message: "rpc 없음" } }),
    getUser: () => ({ data: { user: null }, error: { status: 401, message: "bad_jwt" } }),
    failOn: null,
  };

  class Builder implements PromiseLike<unknown> {
    private op: Op = "select";
    private filters: Filter[] = [];
    private filterText: string[] = [];
    private orders: { col: string; asc: boolean }[] = [];
    private rangeFrom: number | null = null;
    private rangeTo: number | null = null;
    private columns: string | null = null;
    private returning = false;
    private countMode = false;
    private head = false;
    private singleMode: "one" | "maybe" | null = null;
    private payload: unknown;
    private options: Record<string, unknown> = {};

    constructor(private table: string) {}

    select(cols = "*", opts: { count?: string; head?: boolean } = {}) {
      if (this.op === "select") {
        this.countMode = opts.count === "exact";
        this.head = opts.head === true;
      } else {
        this.returning = true;
      }
      this.columns = cols;
      return this;
    }
    insert(rows: Row | Row[]) {
      this.op = "insert";
      this.payload = rows;
      return this;
    }
    update(patch: Row, opts: { count?: string } = {}) {
      this.op = "update";
      this.payload = patch;
      this.countMode = opts.count === "exact";
      return this;
    }
    upsert(rows: Row | Row[], opts: Record<string, unknown> = {}) {
      this.op = "upsert";
      this.payload = rows;
      this.options = opts;
      return this;
    }
    private f(text: string, fn: Filter) {
      this.filters.push(fn);
      this.filterText.push(text);
      return this;
    }
    eq(c: string, v: unknown) {
      return this.f(`${c}=eq.${String(v)}`, (r) => same(r[c], v));
    }
    neq(c: string, v: unknown) {
      return this.f(`${c}=neq.${String(v)}`, (r) => !same(r[c], v));
    }
    in(c: string, vs: unknown[]) {
      return this.f(`${c}=in.(${vs.join(",")})`, (r) => vs.some((v) => same(r[c], v)));
    }
    gte(c: string, v: string | number) {
      return this.f(`${c}=gte.${v}`, (r) => (r[c] as string | number) >= v);
    }
    gt(c: string, v: string | number) {
      return this.f(`${c}=gt.${v}`, (r) => (r[c] as string | number) > v);
    }
    lt(c: string, v: string | number) {
      return this.f(`${c}=lt.${v}`, (r) => (r[c] as string | number) < v);
    }
    lte(c: string, v: string | number) {
      return this.f(`${c}=lte.${v}`, (r) => (r[c] as string | number) <= v);
    }
    order(col: string, opts: { ascending?: boolean } = {}) {
      this.orders.push({ col, asc: opts.ascending !== false });
      return this;
    }
    range(from: number, to: number) {
      this.rangeFrom = from;
      this.rangeTo = to;
      return this;
    }
    limit(n: number) {
      this.rangeFrom = 0;
      this.rangeTo = n - 1;
      return this;
    }
    maybeSingle() {
      this.singleMode = "maybe";
      return this;
    }
    single() {
      this.singleMode = "one";
      return this;
    }

    then<T1, T2>(ok?: (v: unknown) => T1 | PromiseLike<T1>, bad?: (e: unknown) => T2 | PromiseLike<T2>) {
      return Promise.resolve()
        .then(() => this.run())
        .then(ok, bad);
    }

    private project(rows: Row[]): Row[] {
      if (this.columns === null || this.columns.trim() === "*") return rows.map((r) => ({ ...r }));
      const cols = this.columns.split(",").map((c) => c.trim());
      return rows.map((r) => Object.fromEntries(cols.map((c) => [c, r[c] ?? null])));
    }

    private run() {
      fake.calls.push({ table: this.table, op: this.op, filters: this.filterText, payload: this.payload, options: this.options });
      if (fake.failOn && fake.failOn.table === this.table && fake.failOn.op === this.op) {
        return { data: null, error: { message: "가짜 DB 오류" }, count: null };
      }
      const all = (fake.tables[this.table] ??= []);
      const match = (r: Row) => this.filters.every((fn) => fn(r));
      let out: Row[] = [];

      if (this.op === "select") {
        out = all.filter(match);
        for (const o of [...this.orders].reverse()) {
          out.sort((a, b) => {
            const x = a[o.col] as string | number;
            const y = b[o.col] as string | number;
            const c = x < y ? -1 : x > y ? 1 : 0;
            return o.asc ? c : -c;
          });
        }
        const count = out.length;
        if (this.rangeFrom !== null) out = out.slice(this.rangeFrom, (this.rangeTo ?? out.length) + 1);
        if (this.head) return { data: null, error: null, count };
        return this.finish(this.project(out), this.countMode ? count : null);
      }

      if (this.op === "insert") {
        const rows = (Array.isArray(this.payload) ? this.payload : [this.payload]) as Row[];
        for (const r of rows) {
          const row = { ...r };
          const idCol = IDENTITY[this.table];
          if (idCol && row[idCol] === undefined) row[idCol] = Math.max(0, ...all.map((x) => Number(x[idCol]))) + 1;
          all.push(row);
          out.push(row);
        }
      } else if (this.op === "update") {
        for (const r of all.filter(match)) {
          Object.assign(r, this.payload as Row);
          out.push(r);
        }
        if (!this.returning) return { data: null, error: null, count: this.countMode ? out.length : null };
      } else {
        const rows = (Array.isArray(this.payload) ? this.payload : [this.payload]) as Row[];
        const keys = String(this.options.onConflict ?? "id").split(",");
        const same = (a: Row, b: Row) => keys.every((k) => a[k] === b[k]);
        for (const r of rows) {
          const existing = all.find((x) => same(x, r));
          if (existing) {
            if (this.options.ignoreDuplicates) continue;
            Object.assign(existing, r);
            out.push(existing);
          } else {
            all.push({ ...r });
            out.push(r);
          }
        }
      }
      if (!this.returning) return { data: null, error: null, count: null };
      return this.finish(this.project(out), null);
    }

    private finish(rows: Row[], count: number | null) {
      if (this.singleMode === null) return { data: rows, error: null, count };
      if (rows.length === 0) {
        return this.singleMode === "maybe"
          ? { data: null, error: null, count }
          : { data: null, error: { code: "PGRST116", message: "행 없음" }, count };
      }
      return { data: rows[0], error: null, count };
    }
  }

  fake.client = {
    from: (table: string) => new Builder(table),
    // fn_point_balances는 표에서 직접 계산하고, 나머지 함수는 시험마다 fake.rpc로 정한다
    rpc: (name: string, args: Record<string, unknown>) =>
      rpcResult(() =>
        name === "fn_point_balances"
          ? { data: fakePointBalances(fake.tables.point_ledger ?? [], args), error: null }
          : fake.rpc(name, args),
      ),
    auth: { getUser: async (jwt: string) => fake.getUser(jwt) },
  } as unknown as SupabaseClient;
  return fake;
}

/** 관리자 토큰 세 종류: admin(app_metadata) / usermeta(user_metadata만) / 그 밖은 401 */
export function adminAuth(fake: FakeDb): void {
  fake.getUser = (jwt) => {
    if (jwt === "admin-jwt") {
      return { data: { user: { id: "a1", email: "admin@example.com", app_metadata: { role: "admin" }, user_metadata: {} } }, error: null };
    }
    if (jwt === "usermeta-jwt") {
      return { data: { user: { id: "a2", email: "u@example.com", app_metadata: {}, user_metadata: { role: "admin" } } }, error: null };
    }
    return { data: { user: null }, error: { status: 401, message: "bad_jwt" } };
  };
}

export const ADMIN = { authorization: "Bearer admin-jwt" };

export function req(url: string, init: { method?: string; headers?: Record<string, string>; body?: unknown } = {}): Request {
  return new Request(`http://localhost${url}`, {
    method: init.method ?? "GET",
    headers: { ...(init.body !== undefined ? { "content-type": "application/json" } : {}), ...init.headers },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

export const params = <T extends Record<string, string>>(p: T) => ({ params: Promise.resolve(p) });
