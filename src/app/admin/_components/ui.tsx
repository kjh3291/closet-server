"use client";

// 여러 화면에서 같이 쓰는 작은 부품. 모양은 admin.css의 클래스로만 정한다.

import { useEffect, useId, useRef } from "react";
import type { AdminApiError } from "../_lib/api";

/** 화면 제목 + 오른쪽 버튼 자리 */
export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: React.ReactNode }) {
  return (
    <div className="page-header">
      <div>
        <h1 className="page-title">{title}</h1>
        {description && <p className="page-description">{description}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}

/** 불러오는 중 / 오류 / 빈 목록 안내. 데이터가 있으면 아무것도 그리지 않는다 */
export function LoadState({
  loading,
  error,
  empty,
  emptyText = "아직 데이터가 없어요",
  onRetry,
}: {
  loading: boolean;
  error?: AdminApiError;
  empty?: boolean;
  emptyText?: string;
  onRetry?: () => void;
}) {
  if (error) {
    return (
      <div className="notice notice-error" role="alert">
        <span>{error.status === 403 ? "관리자 권한이 없는 계정이에요. 관리자 계정으로 다시 로그인해 주세요." : error.message}</span>
        {onRetry && (
          <button type="button" className="btn" onClick={onRetry}>
            다시 시도
          </button>
        )}
      </div>
    );
  }
  if (loading) return <p className="admin-loading">불러오는 중…</p>;
  if (empty) return <p className="empty">{emptyText}</p>;
  return null;
}

/** 배포 설정이 빠졌을 때 화면 전체가 멈추지 않고 보여 줄 안내 */
export function ConfigError({ missing }: { missing: string[] }) {
  return (
    <main className="login">
      <div className="login-card">
        <h1 className="page-title">관리자 웹 설정이 필요해요</h1>
        <div className="notice notice-error" role="alert">
          <span>
            이 배포에 환경 변수 <code>{missing.join(", ")}</code>가 없어요. Vercel → Settings → Environment Variables에서
            이 배포의 환경(Production/Preview)에 값을 넣고 다시 배포(Redeploy)해 주세요.
          </span>
        </div>
      </div>
    </main>
  );
}

/** 저장 결과 등 짧은 안내 */
export function Notice({ kind, children }: { kind: "error" | "success"; children: React.ReactNode }) {
  return (
    <div className={`notice notice-${kind}`} role={kind === "error" ? "alert" : "status"}>
      {children}
    </div>
  );
}

/** 상태 표시 배지. variant는 admin.css의 badge-<variant> 클래스와 짝 */
export function Badge({ variant, children }: { variant: string; children: React.ReactNode }) {
  return <span className={`badge badge-${variant}`}>{children}</span>;
}

/**
 * 입력 창(모달). 브라우저 기본 <dialog>를 쓴다: Esc로 닫기, 바깥 내용 포커스 막기가 기본으로 된다.
 * open을 false로 바꾸거나 Esc를 누르면 onClose가 불린다.
 */
export function Dialog({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog ref={ref} className="dialog" aria-labelledby={titleId} onClose={onClose}>
      <h2 id={titleId} className="dialog-title">
        {title}
      </h2>
      {open && children}
    </dialog>
  );
}

/** 입력 창 아래 버튼 줄 */
export function DialogActions({
  onCancel,
  submitLabel,
  busy,
  disabled,
  danger,
}: {
  onCancel: () => void;
  submitLabel: string;
  busy?: boolean;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <div className="dialog-actions">
      <button type="button" className="btn" onClick={onCancel} disabled={busy}>
        취소
      </button>
      <button type="submit" className={danger ? "btn btn-danger" : "btn btn-primary"} disabled={busy || disabled}>
        {busy ? "처리 중…" : submitLabel}
      </button>
    </div>
  );
}

/** 라벨 + 입력 칸 한 줄 */
export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}
