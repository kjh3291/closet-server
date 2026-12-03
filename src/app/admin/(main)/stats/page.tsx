"use client";

// M5 통계 (선택, FR-18, B7): 조회 기간 설정, 일별 수집 건수·참여자 수·쿠폰 발급 건수,
// 구간별 체감 피드백(COLD/OK/HOT) 분포. 테스트 계정은 서버가 제외한다. 그래프 없이 표로만.

import { useState } from "react";
import { MAX_STATS_DAYS, dateRange } from "@/lib/admin2/stats";
import { Field, LoadState, Notice, PageHeader } from "../../_components/ui";
import { useApi } from "../../_lib/api";
import { FEEDBACK_KINDS, addDays, feedbackByBand, sumFeedback, todayKst } from "../../_lib/format";
import type { StatsResponse } from "../../_lib/types";

const FEEDBACK_LABEL = { COLD: "추웠다", OK: "적당했다", HOT: "더웠다" } as const;

export default function StatsPage() {
  const today = todayKst();
  const [from, setFrom] = useState(addDays(today, -6));
  const [to, setTo] = useState(today);
  /** [조회]를 눌렀을 때의 기간. 입력 중에는 다시 부르지 않는다 */
  const [range, setRange] = useState({ from: addDays(today, -6), to: today });
  const [rangeError, setRangeError] = useState<string | null>(null);

  const { data, error, loading, reload } = useApi<StatsResponse>(`/v1/admin/stats?from=${range.from}&to=${range.to}`);
  // 새 기간 조회가 실패하면 이전 기간의 표를 숨긴다 (새 기간 결과로 오해하지 않게)
  const daily = error ? [] : (data?.daily ?? []);
  const bands = feedbackByBand(daily);
  const totals = daily.reduce(
    (acc, d) => ({
      collections: acc.collections + d.collections,
      coupons: acc.coupons + d.coupons_issued,
    }),
    { collections: 0, coupons: 0 },
  );

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!from || !to) {
      setRangeError("시작일과 종료일을 모두 골라 주세요");
      return;
    }
    if (from > to) {
      setRangeError("시작일이 종료일보다 늦어요");
      return;
    }
    // 서버(B7)도 같은 기준으로 400을 주지만, 보내기 전에 먼저 막는다
    if (dateRange(from, to).length > MAX_STATS_DAYS) {
      setRangeError(`기간은 최대 ${MAX_STATS_DAYS}일까지 볼 수 있어요`);
      return;
    }
    setRangeError(null);
    if (from === range.from && to === range.to) reload();
    else setRange({ from, to });
  }

  return (
    <>
      <PageHeader title="통계" description="날짜는 한국 시간 기준, 테스트 계정은 빠져요" />

      <form className="filter-bar" onSubmit={onSubmit}>
        <Field label="시작일">
          <input className="input" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="종료일">
          <input className="input" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <button type="submit" className="btn btn-primary" disabled={loading}>
          조회
        </button>
      </form>
      {rangeError && <Notice kind="error">{rangeError}</Notice>}

      <LoadState loading={loading && !data} error={error} empty={!!data && daily.length === 0} emptyText="이 기간에는 기록이 없어요" onRetry={reload} />

      {daily.length > 0 && (
        <>
          <h2 className="section-title">일별 현황</h2>
          <div className="table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>날짜</th>
                  <th className="num">수집</th>
                  <th className="num">참여자</th>
                  <th className="num">쿠폰 발급</th>
                  {FEEDBACK_KINDS.map((k) => (
                    <th key={k} className="num">
                      {FEEDBACK_LABEL[k]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {daily.map((d) => {
                  const fb = sumFeedback(d.feedback);
                  return (
                    <tr key={d.date}>
                      <td>{d.date}</td>
                      <td className="num">{d.collections}</td>
                      <td className="num">{d.active_users}</td>
                      <td className="num">{d.coupons_issued}</td>
                      {FEEDBACK_KINDS.map((k) => (
                        <td key={k} className="num">
                          {fb[k]}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td>합계</td>
                  <td className="num">{totals.collections}</td>
                  {/* 참여자는 날마다 같은 사람이 겹칠 수 있어 합치지 않는다 */}
                  <td className="num">—</td>
                  <td className="num">{totals.coupons}</td>
                  {FEEDBACK_KINDS.map((k) => (
                    <td key={k} className="num">
                      {bands.reduce((sum, b) => sum + b.counts[k], 0)}
                    </td>
                  ))}
                </tr>
              </tfoot>
            </table>
          </div>

          <h2 className="section-title">구간별 체감 피드백</h2>
          {bands.length === 0 ? (
            <p className="empty">이 기간에는 피드백이 없어요</p>
          ) : (
            <div className="table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>추천 구간</th>
                    {FEEDBACK_KINDS.map((k) => (
                      <th key={k} className="num">
                        {FEEDBACK_LABEL[k]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {bands.map((b) => (
                    <tr key={b.band}>
                      {/* band-b1~b6: admin.css의 구간 색(#31) */}
                      <td className={`band band-${b.band.toLowerCase()}`}>{b.band}</td>
                      {FEEDBACK_KINDS.map((k) => (
                        <td key={k} className="num">
                          {b.counts[k]}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </>
  );
}
