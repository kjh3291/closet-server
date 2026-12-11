// 사용자 API(A2~A6)가 쓰는 DB 조회. 라우트는 supabase를 직접 부르지 않고 이 파일만 부른다.
// 테스트에서는 이 모듈을 통째로 가짜로 바꾼다 (tests/unit/api-a).
// DB·통신 오류는 원인을 로그에만 남기고 ApiError INTERNAL(500)로 바꾼다.

import type { SupabaseClient } from "@supabase/supabase-js";
import { db } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { pointSumsOf } from "@/lib/points";
import type { BmiBand } from "@/recommend";
import type { Visit } from "@/recommend/personal";
import { calibrate } from "@/sync/calibration";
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

// ───────── A16·A17 학번·PIN ─────────

/**
 * users 행에 토큰 해시·PIN 해시를 쓰는 곳의 오류 로그. supabase 오류의 details에는
 * "Failing row contains (…)"처럼 행 값(해시 포함)이 들어갈 수 있어 code와 message만 남긴다.
 */
function failQuiet(where: string, error: unknown): never {
  const e = error as { code?: unknown; message?: unknown };
  console.error(`[user/queries] ${where} 실패`, { code: e?.code, message: e?.message });
  throw new ApiError("INTERNAL");
}

/**
 * A16 학번·PIN 저장. 학번이 null이면 PIN 해시도 지운다. 어느 쪽이든 실패 횟수·잠금은 초기화한다.
 * 다른 계정이 이미 쓰는 학번이면(unique 위반 23505) 409 STUDENT_ID_TAKEN.
 * 같은 계정이 같은 값을 다시 보내면 자기 행만 바뀌므로 위반이 아니다(PIN만 바뀐다).
 */
export async function updateStudentId(
  userId: string,
  studentId: string | null,
  pinHash: string | null,
  supabase: SupabaseClient = db(),
): Promise<void> {
  const { error } = await supabase
    .from("users")
    .update({
      student_id: studentId,
      student_pin_hash: studentId === null ? null : pinHash,
      pin_failed_count: 0,
      pin_locked_until: null,
    })
    .eq("id", userId);
  if (error) {
    if ((error as { code?: string }).code === "23505") throw new ApiError("STUDENT_ID_TAKEN");
    failQuiet("updateStudentId", error);
  }
}

export type LoginAttempt =
  | { status: "OK"; userId: string; pinHash: string }
  | { status: "LOCKED" }
  | { status: "NONE" };

/**
 * A17 시도 1회 예약 (DB fn_pin_login_attempt). PIN을 비교하기 전에 DB가 횟수를 먼저 올리므로
 * 동시 요청이 몇 개든 잠금 창(10분)마다 PIN 비교는 최대 5번이다. PIN 해시는 서버 안에서 비교에만 쓴다.
 */
export async function reserveLoginAttempt(studentId: string, supabase: SupabaseClient = db()): Promise<LoginAttempt> {
  const { data, error } = await supabase.rpc("fn_pin_login_attempt", { p_student_id: studentId });
  if (error) failQuiet("reserveLoginAttempt", error);
  const r = (data ?? {}) as { status?: unknown; user_id?: unknown; pin_hash?: unknown };
  if (r.status === "OK" && typeof r.user_id === "string" && typeof r.pin_hash === "string") {
    return { status: "OK", userId: r.user_id, pinHash: r.pin_hash };
  }
  if (r.status === "LOCKED" || r.status === "NONE") return { status: r.status };
  return failQuiet("reserveLoginAttempt", { message: "반환 모양이 다름" });
}

/**
 * A17 로그인 성공: token_hash를 새 값으로 바꾸고 횟수·잠금을 지운다(문장 하나: update … returning id).
 * 예전 토큰은 이때부터 401이 된다. 그 사이 학번이 바뀌었으면(조건 불일치) null.
 * 잠금 조건은 걸지 않는다: 이 요청은 이미 예약된 5번 안의 시도이고, 5번째 예약이 잠금을 걸기 때문에
 * 조건을 걸면 5번째에 맞는 PIN을 넣은 사용자도 429가 된다. 시도 수 상한은 예약 단계가 지킨다.
 */
export async function completeStudentLogin(
  userId: string,
  studentId: string,
  tokenHash: string,
  supabase: SupabaseClient = db(),
): Promise<string | null> {
  const { data, error } = await supabase
    .from("users")
    .update({ token_hash: tokenHash, pin_failed_count: 0, pin_locked_until: null })
    .eq("id", userId)
    .eq("student_id", studentId)
    .select("id")
    .maybeSingle<{ id: string }>();
  if (error) failQuiet("completeStudentLogin", error);
  return data?.id ?? null;
}

// ───────── A3 ─────────

export type LedgerSums = { balance: number; todayCollect: number };

/** 포인트 잔액(전체 합)과 오늘(한국 날짜) 수집 적립 합. DB 함수 fn_point_balances가 합친다 */
export async function ledgerSums(userId: string, kstDay: string, supabase: SupabaseClient = db()): Promise<LedgerSums> {
  return pointSumsOf(supabase, userId, kstDay);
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

/** 활성 센서 + 최신값(없으면 null). 사용 중지(active=false) 센서는 빼고 번호 순으로. 기온은 센서별로 보정한 값 */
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
        latest:
          l === null
            ? null
            : { temperature_c: calibrate(s.id, Number(l.temperature_c)), measured_at: l.measured_at, source: l.source },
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

// ───────── 개인화 A3·A4·A18 (자주 가는 곳·수집 기록) ─────────
// users.favorite_sensor_ids는 auth.ts USER_COLUMNS에 넣지 않고 여기서만 따로 읽는다.
// 운영 DB에 칸이 아직 없어도 다른 API는 그대로 돈다(A3·A4는 실패를 잡아 원래 동작으로).

/** 내가 고른 자주 가는 곳(저장된 순서 그대로). 행이 없으면 [] */
export async function favoriteSensorIds(userId: string, supabase: SupabaseClient = db()): Promise<string[]> {
  const { data, error } = await supabase.from("users").select("favorite_sensor_ids").eq("id", userId).maybeSingle();
  if (error) fail("favoriteSensorIds", error);
  const ids = (data as { favorite_sensor_ids?: unknown } | null)?.favorite_sensor_ids;
  return Array.isArray(ids) ? ids.map(String) : [];
}

/** 최근 30일 서로 다른 (센서, 한국 날짜, 한국 시각 '시'). DB 함수 fn_personal_visits */
export async function personalVisits(userId: string, supabase: SupabaseClient = db()): Promise<Visit[]> {
  const { data, error } = await supabase.rpc("fn_personal_visits", { p_user: userId });
  if (error) fail("personalVisits", error);
  return ((data ?? []) as { sensor_id: unknown; kst_day: unknown; kst_hour: unknown }[]).map((r) => ({
    sensor_id: String(r.sensor_id),
    kst_day: String(r.kst_day),
    kst_hour: Number(r.kst_hour),
  }));
}

/** 활성 센서 id 전체 (A3 자주 가는 곳에서 비활성 센서를 빼는 데 쓴다) */
export async function activeSensorIds(supabase: SupabaseClient = db()): Promise<Set<string>> {
  const { data, error } = await supabase.from("sensors").select("id").eq("active", true);
  if (error) fail("activeSensorIds", error);
  return new Set(((data ?? []) as { id: string }[]).map((r) => r.id));
}

/** 주어진 id 중 등록된 활성 센서 (A18 검사, in 조회 1번) */
export async function activeSensorIdsAmong(ids: readonly string[], supabase: SupabaseClient = db()): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const { data, error } = await supabase.from("sensors").select("id").in("id", [...ids]).eq("active", true);
  if (error) fail("activeSensorIdsAmong", error);
  return new Set(((data ?? []) as { id: string }[]).map((r) => r.id));
}

/** A18 자주 가는 곳 저장(통째로 바꾼다). 빈 배열 = 해제 */
export async function updateFavoriteSensors(
  userId: string,
  ids: readonly string[],
  supabase: SupabaseClient = db(),
): Promise<void> {
  const { error } = await supabase.from("users").update({ favorite_sensor_ids: [...ids] }).eq("id", userId);
  if (error) fail("updateFavoriteSensors", error);
}
