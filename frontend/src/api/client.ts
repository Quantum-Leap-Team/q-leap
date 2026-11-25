import { useAppStore } from "../store/useAppStore";

export interface ApiRequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  keepalive?: boolean;
}

export async function api<T = unknown>(
  path: string,
  opts: ApiRequestOptions = {}
): Promise<T> {
  const { token, scope } = useAppStore.getState();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Qleap-Scope": scope === "all" ? "all" : "mine",
    ...(opts.headers || {}),
  };

  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const response = await fetch(path, {
    method: opts.method || "GET",
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    signal: opts.signal,
    keepalive: opts.keepalive,
  });

  if (!response.ok) {
    let detail = `Ошибка ${response.status}`;
    try {
      const errJson = await response.json();
      if (errJson?.detail) {
        detail =
          typeof errJson.detail === "string"
            ? errJson.detail
            : JSON.stringify(errJson.detail);
      }
    } catch {
      // ignore json parse error
    }
    throw new Error(detail);
  }

  return (await response.json()) as T;
}

export function track(kind: string, extra: Record<string, unknown> = {}): void {
  const { token, companyId } = useAppStore.getState();
  if (!token) return;
  api("/api/v2/track", {
    method: "POST",
    body: {
      kind,
      company_id: extra.company_id || companyId || undefined,
      ...extra,
    },
    keepalive: true,
  }).catch(() => {});
}
