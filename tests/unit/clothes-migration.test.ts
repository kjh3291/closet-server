// 의복 목록 어긋남 방지: data/clothes.json(담당: 서종혁)과 원격 DB에 들어가는 마이그레이션 values가 같은지 본다.
// json을 고치면 새 마이그레이션을 만들고 아래 MIGRATION 경로를 그 파일로 바꾼다.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const JSON_PATH = new URL("../../data/clothes.json", import.meta.url);
const MIGRATION = new URL("../../supabase/migrations/20261203000200_clothes_rewards.sql", import.meta.url);

type Item = {
  id: string;
  name: string;
  slot: string;
  style: string;
  bands: string[];
  is_default: boolean;
  milestone: number | null;
};

const items = (JSON.parse(readFileSync(JSON_PATH, "utf8")) as { items: Item[] }).items;
const sql = readFileSync(MIGRATION, "utf8");

/** 마이그레이션 values의 한 행: ('id', '이름', 'SLOT', 'STYLE', '{B1,B2}', true, null) */
const ROW = /\(\s*'([^']*)',\s*'([^']*)',\s*'([^']*)',\s*'([^']*)',\s*'\{([^}]*)\}',\s*(true|false),\s*(null|\d+)\s*\)/g;

const rows: Item[] = [...sql.matchAll(ROW)].map((m) => ({
  id: m[1]!,
  name: m[2]!,
  slot: m[3]!,
  style: m[4]!,
  bands: m[5] === "" ? [] : m[5]!.split(","),
  is_default: m[6] === "true",
  milestone: m[7] === "null" ? null : Number(m[7]),
}));

describe("data/clothes.json ↔ 마이그레이션 의복 목록", () => {
  it("개수가 같다 (22벌)", () => {
    expect(items).toHaveLength(22);
    expect(rows).toHaveLength(items.length);
  });

  it("json의 모든 옷이 같은 값으로 마이그레이션에 있다", () => {
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const item of items) {
      const { id, name, slot, style, bands, is_default, milestone } = item;
      expect(byId.get(id), id).toEqual({ id, name, slot, style, bands, is_default, milestone });
    }
  });

  it("마이그레이션에 json에 없는 옷이 없다 (id 중복 없음)", () => {
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
    const ids = new Set(items.map((i) => i.id));
    expect(rows.filter((r) => !ids.has(r.id))).toEqual([]);
  });
});
