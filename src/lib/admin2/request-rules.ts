// B8·B9 맞춤 요청 판단 기준(request_rules) 도우미

import { toIsoUtc } from "../time";
import { num } from "./query";

export const RULE_COLUMNS = "request_type, enabled, delta_c, weekly_limit, auto_apply, guide_text, updated_by, updated_at";

export type RuleRow = {
  request_type: "COLD_SENSITIVE" | "HOT_SENSITIVE";
  enabled: boolean;
  delta_c: number | string;
  weekly_limit: number;
  auto_apply: boolean;
  guide_text: string;
  updated_by: string | null;
  updated_at: string | null;
};

/** openapi RequestRule 모양으로. numeric(delta_c)은 숫자로 바꾼다 */
export function toRequestRule(r: RuleRow) {
  return {
    request_type: r.request_type,
    enabled: r.enabled,
    delta_c: num(r.delta_c),
    weekly_limit: num(r.weekly_limit),
    auto_apply: r.auto_apply,
    guide_text: r.guide_text,
    updated_by: r.updated_by,
    updated_at: r.updated_at ? toIsoUtc(r.updated_at) : null,
  };
}
