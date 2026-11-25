import { useAppStore } from "../store/useAppStore";

export interface ApiRequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  keepalive?: boolean;
}

export class ApiError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

async function apiResponse(
  path: string,
  opts: ApiRequestOptions = {}
): Promise<Response> {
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
    throw new ApiError(response.status, detail);
  }

  return response;
}

export async function api<T = unknown>(path: string, opts: ApiRequestOptions = {}): Promise<T> {
  return (await (await apiResponse(path, opts)).json()) as T;
}

export async function downloadPdf(path: string) {
  const response = await apiResponse(path);
  const disposition = response.headers.get("Content-Disposition") || "";
  const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  const filename = encoded ? decodeURIComponent(encoded) : "business-radar.pdf";
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function track(kind: string, extra: Record<string, unknown> = {}): void {
  const { token, companyId, role } = useAppStore.getState();
  if (!token) return;
  api("/api/v2/track", {
    method: "POST",
    body: {
      kind,
      role,
      company_id: extra.company_id || companyId || undefined,
      ...extra,
    },
    keepalive: true,
  }).catch(() => {});
}
