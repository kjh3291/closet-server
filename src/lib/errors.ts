// 공통 에러 형식: {"error": {"code", "message"}} (openapi v0.3.0 components/schemas/Error)
// 라우트에서는 ApiError를 던지고, handle()로 감싸 응답으로 바꾼다.

/** openapi Error.code enum과 같은 순서. 코드를 추가하면 STATUS와 DEFAULT_MESSAGE도 같이 채운다(타입이 강제한다). */
export const ERROR_CODES = [
  "INVALID_FIELD",
  "OUT_OF_RANGE",
  "STALE_PACKET",
  "UNAUTHORIZED",
  "FORBIDDEN",
  "UNKNOWN_SENSOR",
  "NOT_FOUND",
  "REQUEST_ID_CONFLICT",
  "FEEDBACK_ALREADY_DONE",
  "INSUFFICIENT_POINTS",
  "OUT_OF_STOCK",
  "REQUEST_LIMIT_EXCEEDED",
  "REQUEST_DISABLED",
  "REQUEST_ALREADY_REVIEWED",
  "STUDENT_ID_TAKEN",
  "SENSOR_READ_FAIL",
  "WEAK_SIGNAL",
  "LOGIN_LOCKED",
  "INTERNAL",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

/** 에러 코드 → HTTP 상태 (openapi components/responses 설명 기준) */
export const STATUS: Record<ErrorCode, number> = {
  INVALID_FIELD: 400,
  OUT_OF_RANGE: 400,
  STALE_PACKET: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  UNKNOWN_SENSOR: 404,
  NOT_FOUND: 404,
  REQUEST_ID_CONFLICT: 409,
  FEEDBACK_ALREADY_DONE: 409,
  INSUFFICIENT_POINTS: 409,
  OUT_OF_STOCK: 409,
  REQUEST_LIMIT_EXCEEDED: 409,
  REQUEST_DISABLED: 409,
  REQUEST_ALREADY_REVIEWED: 409,
  STUDENT_ID_TAKEN: 409,
  SENSOR_READ_FAIL: 422,
  WEAK_SIGNAL: 422,
  LOGIN_LOCKED: 429,
  INTERNAL: 500,
};

/**
 * 기본 안내 문구. 앱 화면에 그대로 보일 수 있으므로 사용자에게 하는 말로 쓴다.
 * DB 함수가 같은 코드를 돌려줄 때와 문구가 같아야 한다(tests/unit/errors.test.ts가 마이그레이션과 비교).
 */
export const DEFAULT_MESSAGE: Record<ErrorCode, string> = {
  INVALID_FIELD: "요청 형식이 올바르지 않습니다",
  OUT_OF_RANGE: "측정값이 허용 범위를 벗어났습니다",
  STALE_PACKET: "측정 시각이 너무 오래되었거나 미래입니다",
  UNAUTHORIZED: "다시 시작해 주세요",
  FORBIDDEN: "권한이 없습니다",
  UNKNOWN_SENSOR: "등록되지 않은 센서입니다",
  NOT_FOUND: "찾을 수 없습니다",
  REQUEST_ID_CONFLICT: "같은 요청 번호로 다른 내용을 보냈습니다",
  FEEDBACK_ALREADY_DONE: "오늘은 이미 피드백을 보냈어요",
  INSUFFICIENT_POINTS: "포인트가 부족해요",
  OUT_OF_STOCK: "지금은 교환할 수 없는 품목이에요",
  REQUEST_LIMIT_EXCEEDED: "이번 주 요청 횟수를 다 썼어요",
  REQUEST_DISABLED: "지금은 받지 않는 요청이에요",
  REQUEST_ALREADY_REVIEWED: "이미 처리된 요청입니다",
  STUDENT_ID_TAKEN: "이미 다른 계정에 등록된 학번이에요",
  SENSOR_READ_FAIL: "센서 값을 읽지 못했어요. 다시 시도해 주세요",
  WEAK_SIGNAL: "센서에 더 가까이 가 주세요",
  LOGIN_LOCKED: "PIN을 여러 번 틀려서 10분 동안 로그인할 수 없어요",
  INTERNAL: "잠시 후 다시 시도해 주세요",
};

/** 라우트·lib에서 던지는 예상된 오류. handle()이 openapi 형식 응답으로 바꾼다 */
export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly status: number;

  constructor(code: ErrorCode, message?: string) {
    super(message ?? DEFAULT_MESSAGE[code]);
    this.name = "ApiError";
    this.code = code;
    this.status = STATUS[code];
  }
}

/** JSON 응답 */
export function json(status: number, body: unknown): Response {
  return Response.json(body, { status });
}

/** openapi Error 형식 응답 */
export function errorResponse(code: ErrorCode, message?: string): Response {
  return json(STATUS[code], { error: { code, message: message ?? DEFAULT_MESSAGE[code] } });
}

/**
 * Route Handler 감싸기. ApiError는 그 코드로, 그 밖의 오류는 500 INTERNAL로 돌려준다.
 * 모르는 오류의 내용(스택, DB 메시지, 환경 변수 이름)은 응답에 넣지 않고 서버 로그에만 남긴다.
 */
export function handle<A extends unknown[]>(
  fn: (...args: A) => Promise<Response>,
): (...args: A) => Promise<Response> {
  return async (...args: A) => {
    try {
      return await fn(...args);
    } catch (err) {
      if (err instanceof ApiError) return errorResponse(err.code, err.message);
      console.error("[handle] 처리하지 못한 오류", err);
      return errorResponse("INTERNAL");
    }
  };
}
