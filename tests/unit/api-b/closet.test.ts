// A8 GET /v1/closet · A9 PUT /v1/closet/wearing
import { beforeEach, describe, expect, it, vi } from "vitest";
import { nextMilestone } from "@/lib/user2/closet";
import { FakeDb } from "./fake-db";
import { get, OTHER_ID, read, send, state, USER_ID } from "./setup";

vi.mock("@/lib/db", async () => {
  const s = await import("./setup");
  const m = await import("./mocks");
  return { db: () => s.state.fake, callFn: m.callFn };
});
vi.mock("@/lib/auth", async () => ({ requireUser: (await import("./mocks")).requireUser }));

const { GET: closet } = await import("@/app/v1/closet/route");
const { PUT: wear } = await import("@/app/v1/closet/wearing/route");

const clothes = [
  { id: "coat_01", name: "울 코트", slot: "OUTER", style: "CASUAL", bands: ["B1"], is_default: true, milestone: null },
  { id: "tee_01", name: "반팔", slot: "TOP", style: "COMMON", bands: [], is_default: true, milestone: null },
  { id: "pants_01", name: "청바지", slot: "BOTTOM", style: "COMMON", bands: [], is_default: true, milestone: null },
  { id: "m5", name: "목도리", slot: "ACC", style: "COMMON", bands: [], is_default: false, milestone: 5 },
  { id: "m10", name: "패딩", slot: "OUTER", style: "STREET", bands: [], is_default: false, milestone: 10 },
  { id: "m20", name: "니트", slot: "TOP", style: "COMMON", bands: [], is_default: false, milestone: "20" }, // 문자열로 와도
];

const own = (item_id: string, source = "DEFAULT", acquired_at = "2026-11-01T00:00:00Z", user_id = USER_ID) => ({
  user_id,
  item_id,
  source,
  acquired_at,
});
const collections = (n: number, user_id = USER_ID) =>
  Array.from({ length: n }, (_, i) => ({ id: `c${user_id}${i}`, user_id, points_earned: i % 2 === 0 ? 100 : 0 }));

function setup(extra: { owned?: ReturnType<typeof own>[]; n?: number; wearing?: object[] } = {}) {
  state.fake = new FakeDb({
    clothes: clothes.map((c) => ({ ...c })),
    closet_items: extra.owned ?? [own("coat_01"), own("tee_01"), own("pants_01")],
    collections: [...collections(extra.n ?? 3), ...collections(50, OTHER_ID)],
    wearing: (extra.wearing ?? [{ user_id: USER_ID, slot: "OUTER", item_id: "coat_01" }]) as never,
  });
  return state.fake;
}

describe("nextMilestone", () => {
  it("3회 → 5회까지 2회", () => expect(nextMilestone(3, [5, 10, 20], new Set())).toEqual({ collections: 5, remaining: 2 }));
  it("받은 보상은 건너뛴다", () => expect(nextMilestone(3, [5, 10, 20], new Set([5]))).toEqual({ collections: 10, remaining: 7 }));
  it("정확히 5회면 다음은 10", () => expect(nextMilestone(5, [5, 10, 20], new Set([5]))).toEqual({ collections: 10, remaining: 5 }));
  it("모두 받았으면 null", () => expect(nextMilestone(25, [5, 10, 20], new Set([5, 10, 20]))).toBeNull());
  it("보상 의복이 없으면 null", () => expect(nextMilestone(0, [], new Set())).toBeNull());
});

describe("A8 GET /v1/closet", () => {
  beforeEach(() => setup());

  it("모양: items·wearing·next_milestone, 명세에 없는 필드 없음", async () => {
    const r = await read(await closet(get("/v1/closet")));
    expect(r.status).toBe(200);
    expect(Object.keys(r.body).sort()).toEqual(["items", "next_milestone", "wearing"]);
    expect(r.body.items).toEqual([
      { item_id: "coat_01", name: "울 코트", slot: "OUTER", style: "CASUAL", source: "DEFAULT" },
      { item_id: "tee_01", name: "반팔", slot: "TOP", style: "COMMON", source: "DEFAULT" },
      { item_id: "pants_01", name: "청바지", slot: "BOTTOM", style: "COMMON", source: "DEFAULT" },
    ]);
    expect(r.body.wearing).toEqual({ OUTER: "coat_01", TOP: null, BOTTOM: null, ACC: null });
    // 0P 수집까지 3회, 다른 사용자 수집은 세지 않는다
    expect(r.body.next_milestone).toEqual({ collections: 5, remaining: 2 });
  });

  it("5회 보상을 받았으면 10회가 다음", async () => {
    setup({ n: 6, owned: [own("coat_01"), own("m5", "MILESTONE")] });
    const r = await read(await closet(get("/v1/closet")));
    expect(r.body.next_milestone).toEqual({ collections: 10, remaining: 4 });
  });

  it("모두 받았으면 null", async () => {
    setup({ n: 21, owned: [own("m5", "MILESTONE"), own("m10", "MILESTONE"), own("m20", "MILESTONE")] });
    const r = await read(await closet(get("/v1/closet")));
    expect(r.body.next_milestone).toBeNull();
  });

  it("DB 오류 → 500 INTERNAL", async () => {
    state.fake!.failOn.add("closet_items");
    const r = await read(await closet(get("/v1/closet")));
    expect(r.status).toBe(500);
  });

  it("토큰 없음 → 401", async () => {
    expect((await closet(get("/v1/closet", false))).status).toBe(401);
  });
});

describe("A9 PUT /v1/closet/wearing", () => {
  beforeEach(() => setup());

  it("가진 옷을 맞는 칸에 → 200 {wearing}", async () => {
    const r = await read(await wear(send("PUT", "/v1/closet/wearing", { slot: "TOP", item_id: "tee_01" })));
    expect(r).toEqual({ status: 200, body: { wearing: { OUTER: "coat_01", TOP: "tee_01", BOTTOM: null, ACC: null } } });
  });

  it("같은 칸 다시 입으면 덮어쓴다", async () => {
    setup({ owned: [own("coat_01"), own("m10", "MILESTONE")] });
    const r = await read(await wear(send("PUT", "/v1/closet/wearing", { slot: "OUTER", item_id: "m10" })));
    expect((r.body.wearing as Record<string, unknown>).OUTER).toBe("m10");
    expect(state.fake!.tables.wearing!.filter((w) => w.user_id === USER_ID)).toHaveLength(1);
  });

  it("가지지 않은 옷 → 403 FORBIDDEN, 저장하지 않는다", async () => {
    const r = await read(await wear(send("PUT", "/v1/closet/wearing", { slot: "ACC", item_id: "m5" })));
    expect(r.status).toBe(403);
    expect((r.body.error as { code: string }).code).toBe("FORBIDDEN");
    expect(state.fake!.tables.wearing).toHaveLength(1);
  });

  it("다른 사용자가 가진 옷도 403", async () => {
    setup({ owned: [own("coat_01"), own("m5", "MILESTONE", undefined, OTHER_ID)] });
    expect((await wear(send("PUT", "/v1/closet/wearing", { slot: "ACC", item_id: "m5" }))).status).toBe(403);
  });

  it("칸이 맞지 않는 옷 → 400 INVALID_FIELD", async () => {
    const r = await read(await wear(send("PUT", "/v1/closet/wearing", { slot: "OUTER", item_id: "pants_01" })));
    expect(r.status).toBe(400);
    expect((r.body.error as { code: string }).code).toBe("INVALID_FIELD");
    expect(state.fake!.callsTo("wearing")).toBe(0);
  });

  it("item_id null → 그 칸 행 삭제", async () => {
    const r = await read(await wear(send("PUT", "/v1/closet/wearing", { slot: "OUTER", item_id: null })));
    expect(r).toEqual({ status: 200, body: { wearing: { OUTER: null, TOP: null, BOTTOM: null, ACC: null } } });
    expect(state.fake!.tables.wearing).toHaveLength(0);
  });

  it("item_id 키가 없거나 slot이 틀리면 400", async () => {
    expect((await wear(send("PUT", "/v1/closet/wearing", { slot: "TOP" }))).status).toBe(400);
    expect((await wear(send("PUT", "/v1/closet/wearing", { slot: "HAT", item_id: "tee_01" }))).status).toBe(400);
  });
});
