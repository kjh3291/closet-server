"use client";

// 관리자 API 호출. 로그인한 관리자의 access token을 Authorization: Bearer로 붙인다.
// 오류는 명세 Error 모양({"error":{"code","message"}})을 AdminApiError로 바꿔 던진다.

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";

export class AdminApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AdminApiError";
  }
}

/** 알 수 없는 예외도 화면에 보여 줄 수 있게 AdminApiError로 바꾼다 */
export function toApiError(e: unknown): AdminApiError {
  if (e instanceof AdminApiError) return e;
  return new AdminApiError(0, "NETWORK", "서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요");
}

/**
 * 이 브라우저의 세션만 지운다(scope: "local").
 * 관리자 계정을 여러 PC가 같이 쓰므로 기본값(global)으로 지우면 다른 PC의 세션까지 끝난다.
 * 401을 받았을 때 세션을 지우지 않고 로그인 화면으로만 보내면, 로그인 화면이 남은 세션을 보고
 * 다시 /admin으로 보내서 두 화면을 계속 오가게 된다. 그래서 이동 전에 반드시 이 함수를 부른다.
 */
export async function signOutLocal(): Promise<void> {
  try {
    await supabase().auth.signOut({ scope: "local" });
  } catch {
    // 지우기에 실패해도 로그인 화면으로는 보낸다
  }
}

type Method = "GET" | "POST" | "PATCH";

export async function adminFetch<T>(path: string, options: { method?: Method; body?: unknown } = {}): Promise<T> {
  const { data } = await supabase().auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new AdminApiError(401, "UNAUTHORIZED", "로그인이 필요해요");

  const res = await fetch(path, {
    method: options.method ?? "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    cache: "no-store",
  });

  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }

  if (!res.ok) {
    const err = (json as { error?: { code?: string; message?: string } } | null)?.error;
    throw new AdminApiError(res.status, err?.code ?? "INTERNAL", err?.message ?? `요청에 실패했어요 (${res.status})`);
  }
  return json as T;
}

/**
 * GET 한 번 불러오기. path가 null이면 부르지 않는다.
 * 401이면 로그인 화면으로 보낸다. reload()로 다시 부르는 동안에는 이전 데이터를 그대로 보여 준다.
 */
export function useApi<T>(path: string | null) {
  const router = useRouter();
  const [nonce, setNonce] = useState(0);
  const [result, setResult] = useState<{ key: string; data?: T; error?: AdminApiError } | null>(null);
  const key = path === null ? null : `${path}#${nonce}`;

  useEffect(() => {
    if (path === null || key === null) return;
    let alive = true;
    adminFetch<T>(path).then(
      (data) => {
        if (alive) setResult({ key, data });
      },
      (e: unknown) => {
        if (!alive) return;
        const err = toApiError(e);
        if (err.status === 401) {
          void signOutLocal().then(() => router.replace("/admin/login"));
          return;
        }
        setResult((prev) => ({ key, data: prev?.data, error: err }));
      },
    );
    return () => {
      alive = false;
    };
  }, [path, key, router]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  return {
    data: result?.data,
    error: result?.key === key ? result?.error : undefined,
    loading: key !== null && result?.key !== key,
    reload,
  };
}

/** 저장·승인 같은 버튼 동작. 진행 중 표시와 오류 문구를 관리하고, 401이면 로그인 화면으로 보낸다 */
export function useAction() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(
    async <R,>(fn: () => Promise<R>): Promise<R | undefined> => {
      setBusy(true);
      setError(null);
      try {
        return await fn();
      } catch (e) {
        const err = toApiError(e);
        if (err.status === 401) {
          await signOutLocal();
          router.replace("/admin/login");
          return undefined;
        }
        setError(err.message);
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [router],
  );

  const clearError = useCallback(() => setError(null), []);
  return { busy, error, run, clearError };
}
