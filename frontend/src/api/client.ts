import { useAppStore } from "../store/useAppStore";

export interface ApiRequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  keepalive?: boolean;
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function request(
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
    if (response.status === 401 && path !== "/api/v2/login" && useAppStore.getState().token === token) {
      useAppStore.getState().logout();
    }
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
    throw new ApiError(detail, response.status);
  }

  return response;
}

export async function api<T = unknown>(
  path: string,
  opts: ApiRequestOptions = {}
): Promise<T> {
  const response = await request(path, opts);
  return (await response.json()) as T;
}

export type BriefVoice = "xenia" | "eugene";

export async function fetchBriefAudio(text: string, voice: BriefVoice, signal: AbortSignal) {
  const response = await request("/api/v2/brief-audio", { method: "POST", body: { text, voice }, signal });
  return response.blob();
}

export async function downloadPdf(path: string): Promise<void> {
  const response = await request(path, { headers: { Accept: "application/pdf" } });
  if (response.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/pdf") {
    throw new Error("Сервер не вернул PDF. Попробуйте сформировать отчёт заново.");
  }
  const blob = await response.blob();
  const disposition = response.headers.get("Content-Disposition") || "";
  const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  let filename = disposition.match(/filename="?([^";]+)"?/i)?.[1] || "business-radar.pdf";
  if (encoded) {
    try {
      filename = decodeURIComponent(encoded);
    } catch {
      // Оставляем резервное имя, если сервер вернул некорректную кодировку.
    }
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    // Safari должен успеть начать загрузку до освобождения blob URL.
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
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
