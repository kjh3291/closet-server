// 관리자 API(B1~B13) 응답 타입. 기준: closet-project api/openapi.yaml v0.3.1
// 명세가 바뀌면 이 파일을 먼저 맞춘다.

export type SensorFreshness = "FRESH" | "STALE" | "NO_DATA";
export type DataFrom = "LAB" | "APP";
export type RequestType = "COLD_SENSITIVE" | "HOT_SENSITIVE";
export type RequestStatus = "AUTO_APPLIED" | "PENDING" | "APPROVED" | "REJECTED";
export type PointReason = "COLLECT" | "FEEDBACK" | "REDEEM" | "ADMIN";
export type FeedbackKind = "COLD" | "OK" | "HOT";

/** B1 GET /v1/admin/sensors */
export type SensorsResponse = {
  sync: {
    last_success_at: string | null;
    last_error: string | null;
    dropped: { stale: number; duplicate: number; zero: number; out_of_range?: number };
  };
  sensors: AdminSensor[];
};

export type AdminSensor = {
  id: string;
  name: string;
  temperature_c?: number | null;
  measured_at?: string | null;
  source?: DataFrom | null;
  state: SensorFreshness;
  collections_today: number;
};

/** B2 GET /v1/admin/users */
export type UsersResponse = { users: AdminUser[] };

export type AdminUser = {
  user_id: string;
  /** 학번(A16으로 사용자가 등록). 없으면 null */
  student_id: string | null;
  collections: number;
  balance: number;
  is_test?: boolean;
  created_at: string;
};

/** B3 GET /v1/admin/users/{id}/points */
export type UserPointsResponse = {
  user_id: string;
  student_id: string | null;
  balance: number;
  history: PointEntry[];
};

export type PointEntry = {
  id: number;
  amount: number;
  reason: PointReason;
  description: string;
  ref_id?: string | null;
  created_at: string;
};

/** B12 POST /v1/admin/users/{id}/points 응답 */
export type GrantPointsResponse = { grant_id: number; user_id: string; amount: number; balance: number };

/** B13 POST /v1/admin/users/{id}/coupons 응답 */
export type GrantCouponResponse = {
  grant_id: number;
  user_id: string;
  coupon_id: string;
  code: string;
  reward_name: string;
  expires_at: string;
};

/** B4·B5·B6 쿠폰 품목 */
export type RewardsResponse = { rewards: AdminReward[] };

export type AdminReward = {
  id: number;
  name: string;
  cost: number;
  stock: number;
  valid_days: number;
  active: boolean;
  issued_count: number;
};

/** B5 POST 본문 */
export type RewardInput = {
  name: string;
  cost: number;
  stock: number;
  valid_days: number;
  active: boolean;
};

/** B7 GET /v1/admin/stats?from&to */
export type StatsResponse = { daily: DailyStat[] };

export type DailyStat = {
  date: string;
  collections: number;
  active_users: number;
  /** 구간(B1~B5 등)별 COLD/OK/HOT 수 */
  feedback: Record<string, Partial<Record<FeedbackKind, number>>>;
  coupons_issued: number;
};

/** B8·B9 판단 기준 */
export type RulesResponse = { rules: RequestRule[] };

export type RequestRule = {
  request_type: RequestType;
  enabled: boolean;
  delta_c: number;
  weekly_limit: number;
  auto_apply: boolean;
  guide_text: string;
  updated_by?: string | null;
  updated_at?: string | null;
};

/** B9 PATCH 본문에 넣을 수 있는 항목 */
export type RuleInput = Pick<RequestRule, "enabled" | "delta_c" | "weekly_limit" | "auto_apply" | "guide_text">;

/** B10 GET /v1/admin/requests?status=PENDING */
export type PendingRequestsResponse = { items: PendingRequest[] };

export type PendingRequest = {
  id: number;
  user_id: string;
  request_type: RequestType;
  message?: string | null;
  status: RequestStatus;
  created_at: string;
};

/** B11 POST /v1/admin/requests/{id}/review 응답 */
export type ReviewResponse = {
  id: number;
  status: "APPROVED" | "REJECTED";
  request_offset_c: number;
  reviewed_by: string;
};
