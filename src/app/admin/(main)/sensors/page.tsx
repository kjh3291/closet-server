"use client";

// M2 센서 상태 (FR-15, B1): 센서별 최신 기온·측정 시각·출처·상태·오늘 수집 건수,
// 마지막 동기화 시각과 사유별 제외 건수.

import { Badge, LoadState, PageHeader } from "../../_components/ui";
import { useApi } from "../../_lib/api";
import { EMPTY, FRESHNESS_LABEL, SOURCE_LABEL, formatDateTime, formatTemp } from "../../_lib/format";
import type { SensorsResponse } from "../../_lib/types";

export default function SensorsPage() {
  const { data, error, loading, reload } = useApi<SensorsResponse>("/v1/admin/sensors");
  const sensors = data?.sensors ?? [];
  const sync = data?.sync;

  return (
    <>
      <PageHeader
        title="센서 상태"
        description="측정 1시간 이내면 최신이에요"
        actions={
          <button type="button" className="btn" onClick={reload} disabled={loading}>
            새로고침
          </button>
        }
      />

      {sync && (
        <dl className="stat-list" aria-label="동기화 상태">
          <div>
            <dt>마지막 동기화</dt>
            <dd>{formatDateTime(sync.last_success_at)}</dd>
          </div>
          <div>
            <dt>최근 오류</dt>
            <dd>{sync.last_error ?? "없음"}</dd>
          </div>
          <div>
            <dt>제외 — 오래된 값</dt>
            <dd>{sync.dropped.stale}</dd>
          </div>
          <div>
            <dt>중복</dt>
            <dd>{sync.dropped.duplicate}</dd>
          </div>
          <div>
            <dt>0 값</dt>
            <dd>{sync.dropped.zero}</dd>
          </div>
          <div>
            <dt>범위 밖</dt>
            <dd>{sync.dropped.out_of_range ?? 0}</dd>
          </div>
        </dl>
      )}

      <LoadState loading={loading && !data} error={error} empty={!!data && sensors.length === 0} emptyText="등록된 센서가 없어요" onRetry={reload} />

      {sensors.length > 0 && (
        <div className="table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>이름</th>
                <th className="num">기온</th>
                <th>측정 시각</th>
                <th>출처</th>
                <th>상태</th>
                <th className="num">오늘 수집</th>
              </tr>
            </thead>
            <tbody>
              {sensors.map((s) => (
                <tr key={s.id}>
                  <td>{s.id}</td>
                  <td>{s.name}</td>
                  <td className="num">{formatTemp(s.temperature_c)}</td>
                  <td>{formatDateTime(s.measured_at)}</td>
                  <td>{s.source ? SOURCE_LABEL[s.source] : EMPTY}</td>
                  <td>
                    <Badge variant={s.state.toLowerCase()}>{FRESHNESS_LABEL[s.state]}</Badge>
                  </td>
                  <td className="num">{s.collections_today}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
