// 사용자 API(A2~A6)가 쓰는 DB 조회. 라우트는 supabase를 직접 부르지 않고 이 파일만 부른다.
// 테스트에서는 이 모듈을 통째로 가짜로 바꾼다 (tests/unit/api-a).
// DB·통신 오류는 원인을 로그에만 남기고 ApiError INTERNAL(500)로 바꾼다.

import type { SupabaseClient } from "@supabase/supabase-js";
import { db } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import type { BmiBand } from "@/lib/feel";
import type { DataFrom, SensorWithLatest } from "./sensors";

function fail(where: string, error: unknown): never {
  console.error(`[user/queries] ${where} 실패`, error);
  throw new ApiError("INTERNAL");
}

// ───────── A2 ─────────

/** 시작 설정 저장 */
export async function updateProfile(
  userId: string,
  bmiBand: BmiBand,
  styles: string[],
  supabase: SupabaseClient = db(),
): Promise<void> {
  const { error } = await supabase.from("users").update({ bmi_band: bmiBand, styles }).eq("id", userId);
  if (error) fail("updateProfile", error);
}

// ───────── A3 ─────────

/** PostgREST는 한 번에 최대 1000행(기본값)만 주므로 나눠 읽는다 */
const PAGE = 1000;

export type LedgerSums = { balance: number; todayCollect: number };

/** 포인트 잔액(전체 합)과 오늘(한국 날짜) 수집 적립 합 */
export async function ledgerSums(userId: string, kstDay: string, supabase: SupabaseClient = db()): Promise<LedgerSums> {
  let balance = 0;
  let todayCollect = 0;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("point_ledger")
      .select("id, amount, reason, kst_day")
      .eq("user_id", userId)
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) fail("ledgerSums", error);
    const rows = (data ?? []) as { amount: number; reason: string; kst_day: string }[];
    for (const r of rows) {
      const amount = Number(r.amount);
      balance += amount;
      if (r.reason === "COLLECT" && r.kst_day === kstDay) todayCollect += amount;
    }
    if (rows.length < PAGE) break;
  }
  return { balance, todayCollect };
}

/** 하루 수집 적립 한도. DB fn_points_config()가 유일한 기준이다 (코드에 300을 적지 않는다) */
export async function dailyCap(supabase: SupabaseClient = db()): Promise<number> {
  const { data, error } = await supabase.rpc("fn_points_config");
  if (error) fail("dailyCap", error);
  // OUT 인자 함수라 객체 하나 또는 한 줄짜리 배열로 온다
  const row = (Array.isArray(data) ? data[0] : data) as { daily_cap?: unknown } | undefined;
  const cap = Number(row?.daily_cap);
  if (!Number.isInteger(cap)) fail("dailyCap", "daily_cap이 정수가 아님");
  return cap;
}

/** 오늘(한국 날짜) 체감 피드백을 이미 보냈는가 */
export async function feedbackDoneOn(userId: string, kstDay: string, supabase: SupabaseClient = db()): Promise<boolean> {
  const { data, error } = await supabase
    .from("feedback")
    .select("id")
    .eq("user_id", userId)
    .eq("kst_day", kstDay)
    .limit(1);
  if (error) fail("feedbackDoneOn", error);
  return (data ?? []).length > 0;
}

// ───────── A4·A5 ─────────

type LatestRow = { temperature_c: number | string; measured_at: string; source: DataFrom };
type SensorRow = {
  id: string;
  name: string;
  lat: number | string;
  lng: number | string;
  sensor_latest: LatestRow | LatestRow[] | null;
};

/** 센서 번호 순(S2가 S10보다 앞) */
function sensorOrder(a: { id: string }, b: { id: string }): number {
  return Number(a.id.slice(1)) - Number(b.id.slice(1)) || a.id.localeCompare(b.id);
}

/** 활성 센서 + 최신값(없으면 null). 사용 중지(active=false) 센서는 빼고 번호 순으로 */
export async function activeSensorsWithLatest(supabase: SupabaseClient = db()): Promise<SensorWithLatest[]> {
  const { data, error } = await supabase
    .from("sensors")
    .select("id, name, lat, lng, sensor_latest(temperature_c, measured_at, source)")
    .eq("active", true);
  if (error) fail("activeSensorsWithLatest", error);
  return ((data ?? []) as SensorRow[])
    .map((s) => {
      // sensor_latest는 sensors와 1:1이라 객체로 오지만, 배열로 와도 받는다
      const l = Array.isArray(s.sensor_latest) ? (s.sensor_latest[0] ?? null) : s.sensor_latest;
      return {
        id: s.id,
        name: s.name,
        lat: Number(s.lat),
        lng: Number(s.lng),
        latest: l === null ? null : { temperature_c: Number(l.temperature_c), measured_at: l.measured_at, source: l.source },
      };
    })
    .sort(sensorOrder);
}

/** 마지막 동기화 성공 시각 (없으면 null) */
export async function lastSyncSuccessAt(supabase: SupabaseClient = db()): Promise<string | null> {
  const { data, error } = await supabase.from("sync_status").select("last_success_at").eq("id", 1).maybeSingle();
  if (error) fail("lastSyncSuccessAt", error);
  return (data as { last_success_at: string | null } | null)?.last_success_at ?? null;
}

export type ClothRow = { id: string; name: string; slot: string; style: string; bands: string[] };

/** 의복 목록 전체 (id 순) */
export async function allClothes(supabase: SupabaseClient = db()): Promise<ClothRow[]> {
  const { data, error } = await supabase.from("clothes").select("id, name, slot, style, bands").order("id");
  if (error) fail("allClothes", error);
  return (data ?? []) as ClothRow[];
}

/** 사용자가 가진 의복 id */
export async function ownedItemIds(userId: string, supabase: SupabaseClient = db()): Promise<Set<string>> {
  const { data, error } = await supabase.from("closet_items").select("item_id").eq("user_id", userId);
  if (error) fail("ownedItemIds", error);
  return new Set(((data ?? []) as { item_id: string }[]).map((r) => r.item_id));
}

// ───────── A6 ─────────

export type StoredCollection = {
  sensor_id: string;
  temperature_c: number;
  eco2_ppm: number;
  measured_at: string;
  rssi: number;
  response: unknown;
};

/** 같은 사용자·같은 request_id로 저장된 수집 (없으면 null) */
export async function findCollection(
  userId: string,
  requestId: string,
  supabase: SupabaseClient = db(),
): Promise<StoredCollection | null> {
  const { data, error } = await supabase
    .from("collections")
    .select("sensor_id, temperature_c, eco2_ppm, measured_at, rssi, response")
    .eq("user_id", userId)
    .eq("request_id", requestId)
    .maybeSingle();
  if (error) fail("findCollection", error);
  if (data === null) return null;
  const r = data as Record<string, unknown>;
  return {
    sensor_id: String(r.sensor_id),
    temperature_c: Number(r.temperature_c),
    eco2_ppm: Number(r.eco2_ppm),
    measured_at: String(r.measured_at),
    rssi: Number(r.rssi),
    response: r.response,
  };
}

/** 등록된 활성 센서인가 */
export async function isActiveSensor(sensorId: string, supabase: SupabaseClient = db()): Promise<boolean> {
  const { data, error } = await supabase
    .from("sensors")
    .select("id")
    .eq("id", sensorId)
    .eq("active", true)
    .maybeSingle();
  if (error) fail("isActiveSensor", error);
  return data !== null;
}
