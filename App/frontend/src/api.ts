let refreshInFlight: Promise<boolean> | null = null;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function readJson(response: Response): Promise<unknown> {
  const data: unknown = await response.json();
  return data;
}

export function getStringProperty(value: unknown, key: string): string | undefined {
  if (!isRecord(value) || typeof value[key] !== "string") return undefined;
  return value[key];
}

export function getErrorMessage(value: unknown, fallback: string): string {
  return getStringProperty(value, "error") ?? fallback;
}

async function refreshSession(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = fetch("/api/refresh", { method: "POST", credentials: "include" })
      .then(response => response.ok)
      .catch(() => false)
      .finally(() => { refreshInFlight = null; });
  }
  return refreshInFlight;
}

export async function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request = () => fetch(input, { ...init, credentials: "include" });
  const response = await request();
  if ((response.status !== 401 && response.status !== 403) || !await refreshSession()) return response;
  return request();
}
