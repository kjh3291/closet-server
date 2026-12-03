"use client";

// M6 판단 기준 설정 (FR-20, B8·B9): 요청 종류별 사용 여부·보정 폭·주간 횟수·자동 반영·안내 문구.
// 수정은 [수정] 버튼 → 입력 창. 바뀐 항목만 PATCH로 보낸다.

import { useState } from "react";
import { Badge, Dialog, DialogActions, Field, LoadState, Notice, PageHeader } from "../../_components/ui";
import { adminFetch, useAction, useApi } from "../../_lib/api";
import { OFFSET_CHOICES, REQUEST_TYPE_LABEL, changedFields, formatDateTime, formatOffset, parseIntField } from "../../_lib/format";
import type { RequestRule, RuleInput, RulesResponse } from "../../_lib/types";

type Draft = { enabled: boolean; delta_c: number; weekly_limit: string; auto_apply: boolean; guide_text: string };
const EDITABLE_KEYS = ["enabled", "delta_c", "weekly_limit", "auto_apply", "guide_text"] as const;

function toDraft(r: RequestRule): Draft {
  return { enabled: r.enabled, delta_c: r.delta_c, weekly_limit: String(r.weekly_limit), auto_apply: r.auto_apply, guide_text: r.guide_text };
}

function validate(d: Draft): RuleInput | string {
  const weekly = parseIntField(d.weekly_limit);
  if (weekly === null || weekly < 0) return "주간 횟수는 0 이상의 정수로 입력해 주세요";
  if (d.guide_text.trim() === "") return "안내 문구를 입력해 주세요";
  return { enabled: d.enabled, delta_c: d.delta_c, weekly_limit: weekly, auto_apply: d.auto_apply, guide_text: d.guide_text.trim() };
}

export default function RulesPage() {
  const { data, error, loading, reload } = useApi<RulesResponse>("/v1/admin/request-rules");
  const rules = data?.rules ?? [];

  const [editing, setEditing] = useState<RequestRule | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const action = useAction();

  function openEdit(r: RequestRule) {
    setDraft(toDraft(r));
    setFormError(null);
    action.clearError();
    setEditing(r);
  }

  const checked = draft ? validate(draft) : null;
  const patch = editing && checked && typeof checked !== "string" ? changedFields(editing, { ...editing, ...checked }, EDITABLE_KEYS) : null;
  const nothingChanged = patch !== null && Object.keys(patch).length === 0;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!editing || checked === null) return;
    if (typeof checked === "string") {
      setFormError(checked);
      return;
    }
    setFormError(null);
    const type = editing.request_type;
    const result = await action.run(() => adminFetch<RequestRule>(`/v1/admin/request-rules/${type}`, { method: "PATCH", body: patch }));
    if (result) {
      setSaved(`"${REQUEST_TYPE_LABEL[type]}" 기준을 저장했어요`);
      setEditing(null);
      reload();
    }
  }

  return (
    <>
      <PageHeader title="판단 기준" description="맞춤 요청(U9)을 받았을 때 적용할 기준이에요. 주간 횟수는 월요일 0시(한국 시간)부터 세요" />

      {saved && <Notice kind="success">{saved}</Notice>}
      <LoadState loading={loading && !data} error={error} empty={!!data && rules.length === 0} emptyText="판단 기준이 없어요" onRetry={reload} />

      {rules.length > 0 && (
        <div className="table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>요청 종류</th>
                <th>사용</th>
                <th className="num">보정 폭</th>
                <th className="num">주간 횟수</th>
                <th>처리</th>
                <th>안내 문구</th>
                <th>마지막 수정</th>
                <th className="actions" aria-label="동작" />
              </tr>
            </thead>
            <tbody>
              {rules.map((r) => (
                <tr key={r.request_type} className={r.enabled ? undefined : "row-inactive"}>
                  <td>{REQUEST_TYPE_LABEL[r.request_type]}</td>
                  <td>{r.enabled ? <Badge variant="on">사용</Badge> : <Badge variant="off">사용 안 함</Badge>}</td>
                  <td className="num">{formatOffset(r.delta_c)}</td>
                  <td className="num">{r.weekly_limit}회</td>
                  <td className="nowrap">{r.auto_apply ? "자동 반영" : "운영자 검토"}</td>
                  <td>{r.guide_text}</td>
                  <td>
                    {formatDateTime(r.updated_at)}
                    {r.updated_by ? ` · ${r.updated_by}` : ""}
                  </td>
                  <td className="actions">
                    <button type="button" className="btn" onClick={() => openEdit(r)}>
                      수정
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Dialog open={editing !== null} title={editing ? `${REQUEST_TYPE_LABEL[editing.request_type]} 기준 수정` : ""} onClose={() => setEditing(null)}>
        {draft && (
          <form onSubmit={onSubmit} noValidate>
            <label className="field field-inline">
              <input type="checkbox" checked={draft.enabled} onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })} />
              <span>이 종류의 요청 받기</span>
            </label>
            <Field label="보정 폭" hint="체감 기온에 더하는 값. 사용자 누적 보정은 −1.0~1.0℃에서 멈춰요">
              <select className="input" value={draft.delta_c} onChange={(e) => setDraft({ ...draft, delta_c: Number(e.target.value) })}>
                {OFFSET_CHOICES.map((v) => (
                  <option key={v} value={v}>
                    {formatOffset(v)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="주간 횟수" hint="사용자 한 명이 일주일에 보낼 수 있는 횟수(거절된 요청은 세지 않아요)">
              <input className="input" inputMode="numeric" value={draft.weekly_limit} onChange={(e) => setDraft({ ...draft, weekly_limit: e.target.value })} />
            </Field>
            <label className="field field-inline">
              <input type="checkbox" checked={draft.auto_apply} onChange={(e) => setDraft({ ...draft, auto_apply: e.target.checked })} />
              <span>자동 반영 (끄면 요청 검토 화면에서 승인해야 반영돼요)</span>
            </label>
            <Field label="안내 문구" hint="앱의 맞춤 요청 화면에 보여요">
              <textarea className="input" value={draft.guide_text} onChange={(e) => setDraft({ ...draft, guide_text: e.target.value })} />
            </Field>
            {(formError ?? action.error) && <Notice kind="error">{formError ?? action.error}</Notice>}
            <DialogActions onCancel={() => setEditing(null)} submitLabel="저장" busy={action.busy} disabled={nothingChanged} />
          </form>
        )}
      </Dialog>
    </>
  );
}
