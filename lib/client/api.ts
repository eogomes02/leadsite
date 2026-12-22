export async function requestMutation(path: string, method: "PUT" | "POST" | "PATCH" | "DELETE", payload?: unknown, options: { signal?: AbortSignal; accept?: string } = {}) {
  const csrfResponse = await fetch("/api/csrf", { cache: "no-store", ...(options.signal ? { signal: options.signal } : {}) });
  if (!csrfResponse.ok) return csrfResponse;
  const csrf = await csrfResponse.json() as { token?: unknown };
  if (typeof csrf.token !== "string") throw new Error("Não foi possível validar esta sessão.");
  const headers: Record<string, string> = { "X-LeadSite-CSRF": csrf.token };
  if (options.accept) headers.Accept = options.accept;
  if (!(payload instanceof FormData)) headers["Content-Type"] = "application/json";
  return fetch(path, {
    method,
    ...(options.signal ? { signal: options.signal } : {}),
    headers,
    ...(payload === undefined ? {} : { body: payload instanceof FormData ? payload : JSON.stringify(payload) }),
    cache: "no-store",
  });
}

export function updateThemePreference(theme: "auto" | "light" | "dark") {
  if (theme === "auto") window.localStorage.removeItem("leadsite-theme");
  else window.localStorage.setItem("leadsite-theme", theme);
  window.dispatchEvent(new Event("leadsite-theme-change"));
}

