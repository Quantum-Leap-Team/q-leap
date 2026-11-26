export function loadJSON<T>(k: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(k);
    if (!raw) return fallback;
    return (JSON.parse(raw) as T) ?? fallback;
  } catch {
    return fallback;
  }
}

export function saveJSON(k: string, val: unknown): void {
  try {
    localStorage.setItem(k, JSON.stringify(val));
  } catch {
    // ignore storage errors
  }
}
