"use client";

// M3 사용자 포인트 상세 (FR-16, B3): 잔액과 적립·차감 내역.
// 운영자 지급 (#47, B12·B13): [포인트 지급]·[쿠폰 지급] → 입력 창. 사유는 사용자 포인트 내역에도 보인다.

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { Dialog, DialogActions, Field, LoadState, Notice, PageHeader } from "../../../_components/ui";
import { adminFetch, useAction, useApi } from "../../../_lib/api";
import { POINT_REASON_LABEL, formatDateTime, formatPointDelta, formatPoints, parseIntField, shortId } from "../../../_lib/format";
import { grantError } from "../../../_lib/grants";
import type { GrantCouponResponse, GrantPointsResponse, RewardsResponse, UserPointsResponse } from "../../../_lib/types";

/** 열린 입력 창: 없음 / 포인트 지급 / 쿠폰 지급 */
type GrantKind = "points" | "coupon" | null;

export default function UserPointsPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const { data, error, loading, reload } = useApi<UserPointsResponse>(id ? `/v1/admin/users/${encodeURIComponent(id)}/points` : null);
  const history = data?.history ?? [];

  const [granting, setGranting] = useState<GrantKind>(null);
  const [amount, setAmount] = useState("");
  const [rewardId, setRewardId] = useState("");
  const [note, setNote] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const action = useAction();
  // 쿠폰 지급 창을 열 때만 품목 목록을 부른다 (판매 중지 품목도 줄 수 있으므로 전체)
  const rewards = useApi<RewardsResponse>(granting === "coupon" ? "/v1/admin/rewards" : null);

  function openGrant(kind: "points" | "coupon") {
    setAmount("");
    setRewardId("");
    setNote("");
    setFormError(null);
    action.clearError();
    setGranting(kind);
  }

  async function onGrant(e: React.FormEvent) {
    e.preventDefault();
    if (!id || granting === null) return;
    const problem = grantError(granting, amount, rewardId, note);
    if (problem) {
      setFormError(problem);
      return;
    }
    setFormError(null);
    const path = `/v1/admin/users/${encodeURIComponent(id)}/${granting === "points" ? "points" : "coupons"}`;
    if (granting === "points") {
      const result = await action.run(() =>
        adminFetch<GrantPointsResponse>(path, { method: "POST", body: { amount: parseIntField(amount), note: note.trim() } }),
      );
      if (!result) return;
      setSaved(`${formatPoints(result.amount)}를 지급했어요 · 잔액 ${formatPoints(result.balance)}`);
    } else {
      const result = await action.run(() =>
        adminFetch<GrantCouponResponse>(path, { method: "POST", body: { reward_id: parseIntField(rewardId), note: note.trim() } }),
      );
      if (!result) return;
      setSaved(`"${result.reward_name}" 쿠폰을 지급했어요 · 코드 ${result.code}`);
    }
    setGranting(null);
    reload();
  }

  return (
    <>
      <PageHeader
        title={`사용자 ${id ? shortId(id) : ""} 포인트 내역`}
        description={data ? `학번 ${data.student_id ?? "—"} · ${id}` : id}
        actions={
          <>
            <button type="button" className="btn btn-primary" onClick={() => openGrant("points")} disabled={!data}>
              포인트 지급
            </button>
            <button type="button" className="btn" onClick={() => openGrant("coupon")} disabled={!data}>
              쿠폰 지급
            </button>
            <Link href="/admin/users" className="btn">
              목록으로
            </Link>
          </>
        }
      />

      {saved && <Notice kind="success">{saved}</Notice>}

      {data && (
        <dl className="stat-list">
          <div>
            <dt>현재 잔액</dt>
            <dd>{formatPoints(data.balance)}</dd>
          </div>
          <div>
            <dt>내역</dt>
            <dd>{history.length}건</dd>
          </div>
        </dl>
      )}

      <LoadState
        loading={loading && !data}
        error={error}
        empty={!!data && history.length === 0}
        emptyText="아직 포인트 내역이 없어요"
        onRetry={reload}
      />

      {history.length > 0 && (
        <div className="table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>일시</th>
                <th>구분</th>
                <th>내용</th>
                <th className="num">포인트</th>
              </tr>
            </thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.id}>
                  <td>{formatDateTime(h.created_at)}</td>
                  <td>{POINT_REASON_LABEL[h.reason] ?? h.reason}</td>
                  <td>{h.description}</td>
                  <td className={`num ${h.amount >= 0 ? "plus" : "minus"}`}>{formatPointDelta(h.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Dialog open={granting !== null} title={granting === "coupon" ? "쿠폰 지급" : "포인트 지급"} onClose={() => setGranting(null)}>
        <form onSubmit={onGrant} noValidate>
          {granting === "points" ? (
            <Field label="지급 포인트" hint="1~10,000. 하루 적립 상한과 관계없이 바로 잔액에 더해져요">
              <input className="input" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </Field>
          ) : (
            <Field label="쿠폰 품목" hint="포인트는 차감하지 않고 품목 재고만 1 줄어요. 판매 중지 품목도 줄 수 있어요">
              <select className="input" value={rewardId} onChange={(e) => setRewardId(e.target.value)} disabled={!rewards.data}>
                <option value="">{rewards.data ? "품목을 골라 주세요" : "품목을 불러오는 중…"}</option>
                {(rewards.data?.rewards ?? []).map((r) => (
                  <option key={r.id} value={r.id} disabled={r.stock <= 0}>
                    {r.name} · 재고 {r.stock}
                    {r.active ? "" : " · 판매 중지"}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field label="사유" hint="1~100자. 사용자 앱의 포인트 내역에도 보여요 (예: 시연 보상, 오류 보상)">
            <input className="input" value={note} maxLength={100} onChange={(e) => setNote(e.target.value)} />
          </Field>
          {(formError ?? action.error ?? (rewards.error ? rewards.error.message : null)) && (
            <Notice kind="error">{formError ?? action.error ?? rewards.error?.message}</Notice>
          )}
          <DialogActions onCancel={() => setGranting(null)} submitLabel="지급" busy={action.busy} />
        </form>
      </Dialog>
    </>
  );
}
