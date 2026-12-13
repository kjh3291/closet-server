// 요청 검증 스키마 (openapi v0.3.0 requestBody·parameters와 같게 유지한다).
// 형식이 틀리면 400 INVALID_FIELD. 알 수 없는 필드는 거절하지 않고 버린다(zod 기본 동작).
//
// A6 주의: 이 스키마는 검증 3단계(필수 필드·형식)만 본다. 아래는 코드가 달라서 라우트가 순서대로 따로 확인한다.
//   5 기온·eCO2 모두 0 → 422 SENSOR_READ_FAIL / 6 기온 -30~50 → 400 OUT_OF_RANGE
//   7 측정 시각 → 400 STALE_PACKET / 8 rssi -80 미만 → 422 WEAK_SIGNAL

import { z } from "zod";
import { ApiError } from "./errors";

// ───────── 공통 값 ─────────
export const BmiBand = z.enum(["THIN", "NORMAL", "HEAVY"]);
export const Style = z.enum(["CASUAL", "MINIMAL", "STREET", "SPORTY"]);
export const Band = z.enum(["B1", "B2", "B3", "B4", "B5", "B6"]);
export const Slot = z.enum(["OUTER", "TOP", "BOTTOM", "ACC"]);
export const RequestType = z.enum(["COLD_SENSITIVE", "HOT_SENSITIVE"]);
export const Feel = z.enum(["COLD", "OK", "HOT"]);

/** 선호 스타일 1~3개, 중복 없음. 배열 순서 = 우선순위 */
export const Styles = z
  .array(Style)
  .min(1)
  .max(3)
  .refine((a) => new Set(a).size === a.length, { message: "styles에 같은 값이 두 번 있습니다" });

const requestId = z.uuid();
/** DB integer(int4) 범위를 넘는 값이 DB 오류(500)가 되지 않도록 여기서 막는다 */
const int = z.int32();
const finite = z.number().refine(Number.isFinite, { message: "숫자가 아닙니다" });
/** -1.0~1.0, 0.5 단위 (RequestOffset) */
const requestOffset = z
  .number()
  .min(-1)
  .max(1)
  .refine((v) => Number.isInteger(v * 2), { message: "0.5 단위여야 합니다" });
/**
 * 문자열 공통: NUL(\u0000)은 거절한다. Postgres text가 NUL을 받지 못해 DB 오류(500)가 되기 때문이다.
 * 다른 검사(min·trim·길이)는 이 뒤에 붙인다.
 */
const text = () => z.string().refine((s) => !s.includes("\u0000"), { message: "NUL 문자는 쓸 수 없습니다" });
/** Postgres char_length와 같게 코드 포인트 수로 센다 (이모지 1개 = 1자) */
const maxChars = (n: number) =>
  text().refine((s) => [...s].length <= n, { message: `${n}자 이하여야 합니다` });
/**
 * numeric(5, 2) 칸에 들어갈 수 있는 수. 소수 셋째 자리에서 반올림되므로 ±999.995부터는 1000.00이 되어 DB 오류(500)가 난다.
 * 의미상 범위가 아니라 저장 한도만 막는다(명세에 범위가 없다).
 */
const numeric52 = finite.refine((v) => Math.abs(v) < 999.995, { message: "절댓값이 1000보다 작아야 합니다" });

// 쿼리 문자열 → 값
const queryNumber = z
  .string()
  .trim()
  .regex(/^-?\d+(\.\d+)?$/, { message: "숫자가 아닙니다" })
  .transform(Number);
const queryInt = z
  .string()
  .trim()
  .regex(/^\d+$/, { message: "정수가 아닙니다" })
  .transform(Number);
const queryBool = z.enum(["true", "false"]).transform((v) => v === "true");
const pathBigint = z
  .string()
  .regex(/^[1-9]\d{0,15}$/, { message: "id 형식이 아닙니다" })
  .transform(Number)
  .refine(Number.isSafeInteger);

// ───────── 사용자 API ─────────

/** A2 PUT /v1/me/profile */
export const profileBody = z.object({
  bmi_band: BmiBand,
  styles: Styles,
});

/** 학번: 숫자 10자리 (DB users_student_id_check와 같다) */
export const STUDENT_ID_PATTERN = /^[0-9]{10}$/;

/** 학번 문자열: 앞뒤 공백을 빼고 숫자 10자리 */
const studentId = z.string().trim().regex(STUDENT_ID_PATTERN, { message: "학번은 숫자 10자리입니다" });

/** 학번 로그인 PIN: 숫자 정확히 4자리 문자열 (공백을 빼지 않는다) */
const pin = z.string().regex(/^[0-9]{4}$/, { message: "PIN은 숫자 4자리입니다" });

/**
 * A16 PUT /v1/me/student-id — {student_id: 문자열, pin}이면 등록·변경, {student_id: null}이면 학번·PIN 모두 해제.
 * 학번이 문자열인데 pin이 없으면 400. null일 때 pin은 보내도 무시한다.
 */
export const studentIdBody = z
  .object({
    student_id: studentId.nullable(),
    pin: pin.optional(),
  })
  .refine((o) => o.student_id === null || o.pin !== undefined, { message: "pin이 없습니다", path: ["pin"] });

/** A17 POST /v1/auth/student-login — 학번과 PIN 모두 필수 */
export const studentLoginBody = z.object({
  student_id: studentId,
  pin,
});

/** 센서 id 형식 (A18). 등록 여부·활성·시험 센서는 라우트가 404 UNKNOWN_SENSOR로 따로 본다 */
export const SENSOR_ID_PATTERN = /^S[0-9]{1,4}$/;

/** A18 PUT /v1/me/places — 자주 가는 곳 0~64개, 중복 없음. 빈 배열 = 해제. 배열 순서는 그대로 저장한다 */
export const placesBody = z.object({
  favorite_sensor_ids: z
    .array(z.string().regex(SENSOR_ID_PATTERN, { message: "센서 id 형식이 아닙니다" }))
    .max(64)
    .refine((a) => new Set(a).size === a.length, { message: "favorite_sensor_ids에 같은 값이 두 번 있습니다" }),
});

/** A4 GET /v1/recommendation?lat&lng — 둘 다 보내거나 둘 다 빼야 한다 (빼면 CAMPUS_MEDIAN) */
export const recommendationQuery = z
  .object({
    lat: queryNumber.pipe(z.number().min(-90).max(90)).optional(),
    lng: queryNumber.pipe(z.number().min(-180).max(180)).optional(),
  })
  .refine((q) => (q.lat === undefined) === (q.lng === undefined), {
    message: "lat과 lng는 함께 보내야 합니다",
  });

/** A6 POST /v1/collections — 앱이 보내는 lab_sent 등 모르는 필드는 버린다 */
export const collectionBody = z.object({
  request_id: requestId,
  sensor_id: text().min(1),
  temperature_c: finite, // 범위(-30~50)는 6단계 OUT_OF_RANGE
  eco2_ppm: int.min(0),
  measured_at: z.iso.datetime({ offset: true }), // 시각 검사는 7단계 STALE_PACKET
  rssi: int.max(0), // -80 미만은 8단계 WEAK_SIGNAL
});

/** A6 라우트가 3단계 뒤에 쓰는 기준값 (openapi A6 설명) */
export const COLLECTION_RULES = {
  temperatureMinC: -30,
  temperatureMaxC: 50,
  maxAgeMs: 10 * 60 * 1000,
  maxFutureMs: 60 * 1000,
  minRssi: -80,
} as const;

/** A7 POST /v1/feedback — band·feel_temp_c가 null이면(추천 NONE) 400 */
export const feedbackBody = z.object({
  feel: Feel,
  band: Band,
  feel_temp_c: numeric52,
});

/** A9 PUT /v1/closet/wearing — item_id null이면 그 칸을 비운다 (키 자체는 필수) */
export const wearingBody = z.object({
  slot: Slot,
  item_id: text().min(1).nullable(),
});

/** A10 GET /v1/points?limit */
export const pointsQuery = z.object({
  limit: queryInt.pipe(z.number().int().min(1).max(200)).default(50),
});

/** A12 POST /v1/redemptions */
export const redemptionBody = z.object({
  request_id: requestId,
  reward_id: int.min(1),
});

/** A14 POST /v1/requests */
export const requestBody = z.object({
  request_id: requestId,
  request_type: RequestType,
  message: maxChars(100).optional(),
});

// ───────── 관리자 API ─────────

/** B2 GET /v1/admin/users?include_test */
export const adminUsersQuery = z.object({
  include_test: queryBool.default(false),
});

/** B3 /v1/admin/users/{id}/points, B12·B13 지급 */
export const userIdPath = z.object({ id: z.uuid() });

/** 지급 사유: 앞뒤 공백을 뺀 1~100자. 사용자 포인트 내역 설명에도 보인다 */
const grantNote = text().trim().min(1).max(100);

/** B12 POST /v1/admin/users/{id}/points — 1회 1~10,000P */
export const grantPointsBody = z.object({
  amount: int.min(1).max(10000),
  note: grantNote,
});

/** B13 POST /v1/admin/users/{id}/coupons */
export const grantCouponBody = z.object({
  reward_id: int.min(1),
  note: grantNote,
});

const rewardFields = {
  name: text().trim().min(1),
  cost: int.min(1),
  stock: int.min(0),
  valid_days: int.min(1),
  active: z.boolean(),
};

/** B5 POST /v1/admin/rewards (RewardInput) */
export const rewardCreateBody = z.object({
  name: rewardFields.name,
  cost: rewardFields.cost,
  stock: rewardFields.stock,
  valid_days: rewardFields.valid_days,
  active: rewardFields.active.default(true),
});

/** B6 PATCH /v1/admin/rewards/{id} — 바꿀 항목만, 최소 1개 */
export const rewardPatchBody = z
  .object({
    name: rewardFields.name.optional(),
    cost: rewardFields.cost.optional(),
    stock: rewardFields.stock.optional(),
    valid_days: rewardFields.valid_days.optional(),
    active: rewardFields.active.optional(),
  })
  .refine((o) => Object.values(o).some((v) => v !== undefined), { message: "바꿀 항목이 없습니다" });

/** B6 /v1/admin/rewards/{id} */
export const rewardIdPath = z.object({ id: queryInt.pipe(int.min(1)) });

/** B7 GET /v1/admin/stats?from&to (한국 날짜) */
export const statsQuery = z
  .object({
    from: z.iso.date(),
    to: z.iso.date(),
  })
  .refine((q) => q.from <= q.to, { message: "from이 to보다 늦습니다" });

/** B9 PATCH /v1/admin/request-rules/{type} — 바꿀 항목만, 최소 1개 */
export const requestRulePatchBody = z
  .object({
    enabled: z.boolean().optional(),
    delta_c: requestOffset.optional(),
    weekly_limit: int.min(0).optional(),
    auto_apply: z.boolean().optional(),
    guide_text: text().trim().min(1).optional(),
  })
  .refine((o) => Object.values(o).some((v) => v !== undefined), { message: "바꿀 항목이 없습니다" });

/** B9 /v1/admin/request-rules/{type} */
export const requestTypePath = z.object({ type: RequestType });

/** B10 GET /v1/admin/requests?status=PENDING */
export const adminRequestsQuery = z.object({
  status: z.enum(["PENDING"]),
});

/** B11 POST /v1/admin/requests/{id}/review */
export const reviewBody = z.object({
  decision: z.enum(["APPROVE", "REJECT"]),
});

/** B11 /v1/admin/requests/{id} */
export const requestIdPath = z.object({ id: pathBigint });

// ───────── 검사 도우미 ─────────

/** zod 실패 → 400 INVALID_FIELD. 메시지에는 첫 번째 문제 필드 이름만 넣는다(값은 넣지 않는다) */
export function toInvalidField(error: z.ZodError): ApiError {
  const issue = error.issues[0];
  const path = issue && issue.path.length > 0 ? issue.path.join(".") : null;
  return new ApiError("INVALID_FIELD", path ? `${path} 값이 올바르지 않습니다` : undefined);
}

/** 값 검사. 실패하면 ApiError(INVALID_FIELD)를 던진다 */
export function parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const r = schema.safeParse(value);
  if (!r.success) throw toInvalidField(r.error);
  return r.data;
}

/** 요청 본문(JSON) 검사. JSON이 아니어도 400 INVALID_FIELD */
export async function parseBody<S extends z.ZodType>(req: Request, schema: S): Promise<z.output<S>> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw new ApiError("INVALID_FIELD", "본문이 JSON이 아닙니다");
  }
  return parse(schema, body);
}

/** 쿼리 문자열 검사. 같은 이름이 여러 번 오면 첫 값만 본다. 빈 값(?lat=)은 보내지 않은 것으로 본다 */
export function parseQuery<S extends z.ZodType>(req: Request, schema: S): z.output<S> {
  const params = new URL(req.url).searchParams;
  const obj: Record<string, string> = {};
  for (const [k, v] of params) {
    if (!(k in obj) && v !== "") obj[k] = v;
  }
  return parse(schema, obj);
}
