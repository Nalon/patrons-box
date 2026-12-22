export function requestInit({ method = 'GET', body }: { method?: string; body?: unknown } = {}): RequestInit {
  if (body === undefined) return { method, cache: 'no-store' };
  return {
    method,
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify(body),
    cache: 'no-store',
  };
}

export async function request<T = unknown>(route: string, body?: unknown, options: { method?: string } = {}): Promise<T> {
  const method = options.method ?? (body === undefined ? 'GET' : 'POST');
  const response = await fetch(route, requestInit({ method, body }));
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((result as { error?: string }).error ?? `Request failed (${response.status})`);
  return result as T;
}

export const post = <T = unknown>(action: string, body: unknown = {}) =>
  request<T>(`/api/${action}`, body, { method: 'POST' });

export const getJson = <T = unknown>(route: string) => request<T>(route);
