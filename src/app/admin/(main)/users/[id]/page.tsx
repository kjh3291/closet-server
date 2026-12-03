"use client";

// M3 사용자 포인트 상세 (FR-16, B3): 잔액과 적립·차감 내역.

import Link from "next/link";
import { useParams } from "next/navigation";
import { LoadState, PageHeader } from "../../../_components/ui";
import { useApi } from "../../../_lib/api";
import { POINT_REASON_LABEL, formatDateTime, formatPointDelta, formatPoints, shortId } from "../../../_lib/format";
import type { UserPointsResponse } from "../../../_lib/types";

export default function UserPointsPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const { data, error, loading, reload } = useApi<UserPointsResponse>(id ? `/v1/admin/users/${encodeURIComponent(id)}/points` : null);
  const history = data?.history ?? [];

  return (
    <>
      <PageHeader
        title={`사용자 ${id ? shortId(id) : ""} 포인트 내역`}
        description={id}
        actions={
          <Link href="/admin/users" className="btn">
            목록으로
          </Link>
        }
      />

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
    </>
  );
}
