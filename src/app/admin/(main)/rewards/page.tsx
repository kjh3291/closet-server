"use client";

// M4 쿠폰 품목 (FR-17, B4·B5·B6): 품목 추가, 필요 포인트·수량·유효 일수·판매 중지 수정.
// 수정은 [수정] 버튼 → 입력 창(실수로 값이 바뀌지 않게). 바뀐 항목만 PATCH로 보낸다.

import { useState } from "react";
import { Badge, Dialog, DialogActions, Field, LoadState, Notice, PageHeader } from "../../_components/ui";
import { adminFetch, useAction, useApi } from "../../_lib/api";
import { changedFields, formatPoints, parseIntField } from "../../_lib/format";
import type { AdminReward, RewardInput, RewardsResponse } from "../../_lib/types";

/** 입력 창 안의 값. 숫자 칸은 입력 중 빈 값도 허용하려고 문자열로 둔다 */
type Draft = { name: string; cost: string; stock: string; valid_days: string; active: boolean };

const EMPTY_DRAFT: Draft = { name: "", cost: "", stock: "", valid_days: "7", active: true };
const EDITABLE_KEYS = ["name", "cost", "stock", "valid_days", "active"] as const;

function toDraft(r: AdminReward): Draft {
  return { name: r.name, cost: String(r.cost), stock: String(r.stock), valid_days: String(r.valid_days), active: r.active };
}

/** 입력값 검사(명세: cost ≥ 1, stock ≥ 0, valid_days ≥ 1). 통과하면 RewardInput, 아니면 안내 문구 */
function validate(d: Draft): RewardInput | string {
  const name = d.name.trim();
  const cost = parseIntField(d.cost);
  const stock = parseIntField(d.stock);
  const validDays = parseIntField(d.valid_days);
  if (name === "") return "품목 이름을 입력해 주세요";
  if (cost === null || cost < 1) return "필요 포인트는 1 이상의 정수로 입력해 주세요";
  if (stock === null || stock < 0) return "수량은 0 이상의 정수로 입력해 주세요";
  if (validDays === null || validDays < 1) return "유효 일수는 1 이상의 정수로 입력해 주세요";
  return { name, cost, stock, valid_days: validDays, active: d.active };
}

export default function RewardsPage() {
  const { data, error, loading, reload } = useApi<RewardsResponse>("/v1/admin/rewards");
  const rewards = data?.rewards ?? [];

  /** null이면 창 닫힘, "new"면 추가, 품목이면 그 품목 수정 */
  const [editing, setEditing] = useState<AdminReward | "new" | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const action = useAction();

  function openNew() {
    setDraft(EMPTY_DRAFT);
    setFormError(null);
    action.clearError();
    setEditing("new");
  }

  function openEdit(r: AdminReward) {
    setDraft(toDraft(r));
    setFormError(null);
    action.clearError();
    setEditing(r);
  }

  const checked = validate(draft);
  const patch = editing && editing !== "new" && typeof checked !== "string" ? changedFields(editing, { ...editing, ...checked }, EDITABLE_KEYS) : null;
  const nothingChanged = patch !== null && Object.keys(patch).length === 0;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (typeof checked === "string") {
      setFormError(checked);
      return;
    }
    setFormError(null);
    const target = editing;
    const result = await action.run(() =>
      target === "new"
        ? adminFetch<AdminReward>("/v1/admin/rewards", { method: "POST", body: checked })
        : adminFetch<AdminReward>(`/v1/admin/rewards/${target!.id}`, { method: "PATCH", body: patch }),
    );
    if (result) {
      setSaved(target === "new" ? `"${result.name}" 품목을 추가했어요` : `"${result.name}" 품목을 수정했어요`);
      setEditing(null);
      reload();
    }
  }

  const set = (key: keyof Draft) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setDraft((d) => ({ ...d, [key]: key === "active" ? e.target.checked : e.target.value }));

  return (
    <>
      <PageHeader
        title="쿠폰 품목"
        description="판매 중지한 품목은 앱 교환 목록에서 빠져요"
        actions={
          <button type="button" className="btn btn-primary" onClick={openNew}>
            품목 추가
          </button>
        }
      />

      {saved && <Notice kind="success">{saved}</Notice>}
      <LoadState loading={loading && !data} error={error} empty={!!data && rewards.length === 0} emptyText="등록된 품목이 없어요" onRetry={reload} />

      {rewards.length > 0 && (
        <div className="table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>번호</th>
                <th>품목</th>
                <th className="num">필요 포인트</th>
                <th className="num">남은 수량</th>
                <th className="num">유효 일수</th>
                <th className="num">발급</th>
                <th>판매</th>
                <th className="actions" aria-label="동작" />
              </tr>
            </thead>
            <tbody>
              {rewards.map((r) => (
                <tr key={r.id} className={r.active ? undefined : "row-inactive"}>
                  <td>{r.id}</td>
                  <td>{r.name}</td>
                  <td className="num">{formatPoints(r.cost)}</td>
                  <td className="num">{r.stock}</td>
                  <td className="num">{r.valid_days}일</td>
                  <td className="num">{r.issued_count}</td>
                  <td>{r.active ? <Badge variant="on">판매 중</Badge> : <Badge variant="off">판매 중지</Badge>}</td>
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

      <Dialog open={editing !== null} title={editing === "new" ? "품목 추가" : "품목 수정"} onClose={() => setEditing(null)}>
        <form onSubmit={onSubmit} noValidate>
          <Field label="품목 이름">
            <input className="input" value={draft.name} onChange={set("name")} />
          </Field>
          <Field label="필요 포인트" hint="1 이상">
            <input className="input" inputMode="numeric" value={draft.cost} onChange={set("cost")} />
          </Field>
          <Field label="남은 수량" hint="0이면 교환할 수 없어요">
            <input className="input" inputMode="numeric" value={draft.stock} onChange={set("stock")} />
          </Field>
          <Field label="유효 일수" hint="1 이상. 만료는 마지막 날 23:59:59(한국 시간)">
            <input className="input" inputMode="numeric" value={draft.valid_days} onChange={set("valid_days")} />
          </Field>
          <label className="field field-inline">
            <input type="checkbox" checked={draft.active} onChange={set("active")} />
            <span>판매 중</span>
          </label>
          {(formError ?? action.error) && <Notice kind="error">{formError ?? action.error}</Notice>}
          <DialogActions
            onCancel={() => setEditing(null)}
            submitLabel={editing === "new" ? "추가" : "저장"}
            busy={action.busy}
            disabled={nothingChanged}
          />
        </form>
      </Dialog>
    </>
  );
}
