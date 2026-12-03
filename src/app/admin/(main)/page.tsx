"use client";

// 관리자 홈: 숫자 요약 카드 → 누르면 각 화면(M2~M7)으로. 시연 영상의 첫 장면용.
// 새 API 없이 기존 관리자 API(B1·B2·B4·B7·B10)를 같이 불러 요약한다.

import Link from "next/link";
import { LoadState, PageHeader } from "../_components/ui";
import { useApi } from "../_lib/api";
import { EMPTY, formatDateTime, todayKst } from "../_lib/format";
import type { PendingRequestsResponse, RewardsResponse, SensorsResponse, StatsResponse, UsersResponse } from "../_lib/types";

function SummaryCard({
  href,
  label,
  value,
  detail,
  highlight,
}: {
  href: string;
  label: string;
  value: string;
  detail?: string;
  highlight?: boolean;
}) {
  return (
    <Link href={href} className={highlight ? "summary-card summary-card-highlight" : "summary-card"}>
      <div className="summary-card-label">{label}</div>
      <div className="summary-card-value">{value}</div>
      {detail && <div className="summary-card-detail">{detail}</div>}
    </Link>
  );
}

export default function AdminHomePage() {
  const today = todayKst();
  const sensors = useApi<SensorsResponse>("/v1/admin/sensors");
  const users = useApi<UsersResponse>("/v1/admin/users");
  const rewards = useApi<RewardsResponse>("/v1/admin/rewards");
  const stats = useApi<StatsResponse>(`/v1/admin/stats?from=${today}&to=${today}`);
  const pending = useApi<PendingRequestsResponse>("/v1/admin/requests?status=PENDING");

  const all = [sensors, users, rewards, stats, pending];
  const firstError = all.find((r) => r.error)?.error;
  const loading = all.some((r) => r.loading && r.data === undefined);
  const reloadAll = () => all.forEach((r) => r.reload());

  const sensorList = sensors.data?.sensors ?? [];
  const notFresh = sensorList.filter((s) => s.state !== "FRESH").length;
  const todayStat = stats.data?.daily.find((d) => d.date === today);
  const rewardList = rewards.data?.rewards ?? [];
  const onSale = rewardList.filter((r) => r.active).length;
  const pendingCount = pending.data?.items.length;

  const show = (n: number | undefined) => (n === undefined ? EMPTY : n.toLocaleString("ko-KR"));

  return (
    <>
      <PageHeader
        title="관리자 홈"
        description={`오늘 ${today} 기준`}
        actions={
          <button type="button" className="btn" onClick={reloadAll}>
            새로고침
          </button>
        }
      />
      <LoadState loading={loading} error={firstError} onRetry={reloadAll} />
      <div className="summary-grid">
        <SummaryCard
          href="/admin/sensors"
          label="센서"
          value={sensors.data ? `${show(sensorList.length)}곳` : EMPTY}
          detail={
            sensors.data
              ? `최신 아님 ${notFresh}곳 · 마지막 동기화 ${formatDateTime(sensors.data.sync.last_success_at)}`
              : undefined
          }
        />
        <SummaryCard
          href="/admin/stats"
          label="오늘 수집"
          value={stats.data ? `${show(todayStat?.collections ?? 0)}건` : EMPTY}
          detail={stats.data ? `참여자 ${show(todayStat?.active_users ?? 0)}명 · 쿠폰 발급 ${show(todayStat?.coupons_issued ?? 0)}건` : undefined}
        />
        <SummaryCard
          href="/admin/users"
          label="사용자"
          value={users.data ? `${show(users.data.users.length)}명` : EMPTY}
          detail="테스트 계정 제외"
        />
        <SummaryCard
          href="/admin/requests"
          label="검토 대기 요청"
          value={pendingCount === undefined ? EMPTY : `${show(pendingCount)}건`}
          detail="맞춤 요청 승인·반려"
          highlight={(pendingCount ?? 0) > 0}
        />
        <SummaryCard
          href="/admin/rewards"
          label="쿠폰 품목"
          value={rewards.data ? `${show(onSale)}개 판매 중` : EMPTY}
          detail={rewards.data ? `전체 ${show(rewardList.length)}개` : undefined}
        />
        <SummaryCard href="/admin/rules" label="판단 기준" value="설정" detail="맞춤 요청 종류별 보정 폭·횟수" />
      </div>
    </>
  );
}
