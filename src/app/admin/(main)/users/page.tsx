"use client";

// M3 사용자·포인트 (FR-16, B2): 사용자별 누적 수집 수·포인트 잔액. 누르면 포인트 상세(B3).

import Link from "next/link";
import { useState } from "react";
import { Badge, LoadState, PageHeader } from "../../_components/ui";
import { useApi } from "../../_lib/api";
import { formatDateTime, formatPoints, shortId } from "../../_lib/format";
import type { UsersResponse } from "../../_lib/types";

export default function UsersPage() {
  const [includeTest, setIncludeTest] = useState(false);
  const { data, error, loading, reload } = useApi<UsersResponse>(`/v1/admin/users?include_test=${includeTest}`);
  const users = data?.users ?? [];

  return (
    <>
      <PageHeader
        title="사용자·포인트"
        description="사용자를 누르면 포인트 적립·차감 내역을 볼 수 있어요"
        actions={
          <>
            <label className="field field-inline">
              <input type="checkbox" checked={includeTest} onChange={(e) => setIncludeTest(e.target.checked)} />
              <span>테스트 계정 포함</span>
            </label>
            <button type="button" className="btn" onClick={reload} disabled={loading}>
              새로고침
            </button>
          </>
        }
      />

      <LoadState loading={loading && !data} error={error} empty={!!data && users.length === 0} emptyText="아직 가입한 사용자가 없어요" onRetry={reload} />

      {users.length > 0 && (
        <div className="table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>사용자</th>
                <th>학번</th>
                <th>가입</th>
                <th className="num">누적 수집</th>
                <th className="num">포인트 잔액</th>
                <th>구분</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.user_id}>
                  <td>
                    <Link href={`/admin/users/${u.user_id}`} className="link-button" title={u.user_id}>
                      {shortId(u.user_id)}
                    </Link>
                  </td>
                  <td>{u.student_id ?? "—"}</td>
                  <td>{formatDateTime(u.created_at)}</td>
                  <td className="num">{u.collections}</td>
                  <td className="num">{formatPoints(u.balance)}</td>
                  <td>{u.is_test ? <Badge variant="test">테스트</Badge> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
