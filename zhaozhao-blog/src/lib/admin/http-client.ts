export type AdminApiResult<T = unknown> = {
  data?: T;
  error?: string;
  fieldErrors?: Record<string, string[]>;
};

export function formatAdminError(result: AdminApiResult<unknown>, fallback: string): string {
  const detail = Object.values(result.fieldErrors ?? {})
    .flat()
    .filter(Boolean)
    .join(" ");
  return detail || result.error || fallback;
}

export async function readAdminJsonResponse<T = unknown>(
  response: Response,
  fallback: string,
): Promise<AdminApiResult<T>> {
  const raw = await response.text();
  if (!raw.trim()) {
    if (response.ok) return {};
    return { error: `${fallback}（HTTP ${response.status}）` };
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object") {
      return parsed as AdminApiResult<T>;
    }
    return response.ok ? {} : { error: `${fallback}（HTTP ${response.status}）` };
  } catch {
    return { error: response.ok ? fallback : `${fallback}（HTTP ${response.status}）` };
  }
}
