// Random id for this browser, sent with every request: the server lets it change or delete what
// it added for 24 hours. Clearing site data gives up that ability.
const editor: string = (localStorage.editor ??= crypto.randomUUID());

// JSON in, JSON out; a non-2xx response throws its `error` message for display.
export async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<T> {
  const res = await fetch(`/api/${path}`, {
    method,
    headers: {
      "X-Editor": editor,
      ...headers,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? `Request failed (${res.status})`);
  return json as T;
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
