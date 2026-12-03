"use client";

// M7 요청 검토 (FR-20, B10·B11): 검토 대기 맞춤 요청의 내용과 보정 예정값을 보고 승인 또는 반려.
// 보정 예정값은 판단 기준(B8)의 종류별 보정 폭이다. 실수 방지를 위해 버튼 → 확인 창 → 처리.

import { useState } from "react";
import { Dialog, DialogActions, LoadState, Notice, PageHeader } from "../../_components/ui";
import { adminFetch, toApiError, useAction, useApi } from "../../_lib/api";
import { EMPTY, REQUEST_TYPE_LABEL, formatDateTime, formatOffset, shortId } from "../../_lib/format";
import type { PendingRequest, PendingRequestsResponse, RequestType, ReviewResponse, RulesResponse } from "../../_lib/types";

type Decision = "APPROVE" | "REJECT";

export default function RequestsPage() {
  const pending = useApi<PendingRequestsResponse>("/v1/admin/requests?status=PENDING");
  const rules = useApi<RulesResponse>("/v1/admin/request-rules");
  const items = pending.data?.items ?? [];

  const deltaOf = (type: RequestType): number | undefined => rules.data?.rules.find((r) => r.request_type === type)?.delta_c;

  const [target, setTarget] = useState<{ item: PendingRequest; decision: Decision } | null>(null);
  const [result, setResult] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const action = useAction();

  function open(item: PendingRequest, decision: Decision) {
    action.clearError();
    setTarget({ item, decision });
  }

  async function onConfirm(e: React.FormEvent) {
    e.preventDefault();
    if (!target) return;
    const { item, decision } = target;
    // 목록이 이미 바뀐 경우: 오류로 남기지 않고 창을 닫은 뒤 목록을 새로 불러온다
    let stale: "reviewed" | "missing" | null = null;
    const res = await action.run(async () => {
      try {
        return await adminFetch<ReviewResponse>(`/v1/admin/requests/${item.id}/review`, { method: "POST", body: { decision } });
      } catch (err) {
        const apiErr = toApiError(err);
        if (apiErr.code === "REQUEST_ALREADY_REVIEWED") {
          stale = "reviewed"; // 409: 다른 관리자가 먼저 처리함
          return undefined;
        }
        if (apiErr.status === 404) {
          stale = "missing"; // 404: 요청이 없어짐
          return undefined;
        }
        throw err;
      }
    });
    if (res) {
      setResult({
        kind: "success",
        text:
          res.status === "APPROVED"
            ? `요청 ${res.id}번을 승인했어요. 이 사용자의 맞춤 요청 보정값은 이제 ${formatOffset(res.request_offset_c)}예요`
            : `요청 ${res.id}번을 반려했어요`,
      });
    } else if (stale === "reviewed") {
      setResult({ kind: "error", text: `요청 ${item.id}번은 이미 처리됐어요. 목록을 새로 불러왔어요` });
    } else if (stale === "missing") {
      setResult({ kind: "error", text: `요청 ${item.id}번을 찾을 수 없어요. 목록을 새로 불러왔어요` });
    } else {
      return; // 그 밖의 오류는 확인 창 안에 보여 준다
    }
    setTarget(null);
    pending.reload();
  }

  const reloadAll = () => {
    pending.reload();
    rules.reload();
  };

  return (
    <>
      <PageHeader
        title="요청 검토"
        description="자동 반영을 끈 요청 종류는 여기서 승인해야 사용자에게 반영돼요"
        actions={
          <button type="button" className="btn" onClick={reloadAll} disabled={pending.loading}>
            새로고침
          </button>
        }
      />

      {result && <Notice kind={result.kind}>{result.text}</Notice>}
      <LoadState
        loading={pending.loading && !pending.data}
        error={pending.error ?? rules.error}
        empty={!!pending.data && items.length === 0}
        emptyText="검토할 요청이 없어요"
        onRetry={reloadAll}
      />

      {items.length > 0 && (
        <div className="table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>번호</th>
                <th>요청 시각</th>
                <th>사용자</th>
                <th>종류</th>
                <th>내용</th>
                <th className="num">보정 예정값</th>
                <th className="actions" aria-label="동작" />
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const delta = deltaOf(item.request_type);
                return (
                  <tr key={item.id}>
                    <td>{item.id}</td>
                    <td>{formatDateTime(item.created_at)}</td>
                    <td title={item.user_id}>{shortId(item.user_id)}</td>
                    <td>{REQUEST_TYPE_LABEL[item.request_type]}</td>
                    <td>{item.message || EMPTY}</td>
                    <td className="num">{delta === undefined ? EMPTY : formatOffset(delta)}</td>
                    <td className="actions">
                      <button type="button" className="btn btn-primary" onClick={() => open(item, "APPROVE")}>
                        승인
                      </button>{" "}
                      <button type="button" className="btn" onClick={() => open(item, "REJECT")}>
                        반려
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Dialog
        open={target !== null}
        title={target ? `요청 ${target.item.id}번 ${target.decision === "APPROVE" ? "승인" : "반려"}` : ""}
        onClose={() => setTarget(null)}
      >
        {target && (
          <form onSubmit={onConfirm}>
            <dl className="dialog-summary">
              <dt>종류</dt>
              <dd>{REQUEST_TYPE_LABEL[target.item.request_type]}</dd>
              <dt>내용</dt>
              <dd>{target.item.message || EMPTY}</dd>
              <dt>사용자</dt>
              <dd>{target.item.user_id}</dd>
            </dl>
            <p>
              {target.decision === "APPROVE"
                ? (() => {
                    const delta = deltaOf(target.item.request_type);
                    return `승인하면 이 사용자의 맞춤 요청 보정값에 ${delta === undefined ? "판단 기준의 보정 폭" : formatOffset(delta)}만큼 더해져요(−1.0~1.0℃에서 멈춤).`;
                  })()
                : "반려하면 사용자 앱에 '거절'로 표시되고, 주간 요청 횟수에는 세지 않아요."}
            </p>
            {action.error && <Notice kind="error">{action.error}</Notice>}
            <DialogActions
              onCancel={() => setTarget(null)}
              submitLabel={target.decision === "APPROVE" ? "승인" : "반려"}
              busy={action.busy}
              danger={target.decision === "REJECT"}
            />
          </form>
        )}
      </Dialog>
    </>
  );
}
