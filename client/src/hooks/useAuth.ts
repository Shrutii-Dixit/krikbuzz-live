import { useCallback, useState } from "react";
import type { AuthState } from "../lib/types";

const STORAGE_KEY = "krikbuzz-auth";

function readStoredAuth(): AuthState | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<AuthState>;
    if (
      typeof parsed.token === "string" &&
      parsed.user &&
      typeof parsed.user.id === "number" &&
      typeof parsed.user.email === "string" &&
      typeof parsed.user.name === "string"
    ) {
      return { token: parsed.token, user: parsed.user };
    }
  } catch {
    // Ignore corrupt or unavailable storage and treat the user as logged out.
  }
  return null;
}

async function postAuth(
  path: string,
  body: Record<string, string>
): Promise<{ token: string; user: AuthState["user"] }> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  const data = (await response.json().catch(() => ({}))) as {
    token?: string;
    user?: AuthState["user"];
    error?: string;
  };
  if (!response.ok || !data.token || !data.user) {
    throw new Error(data.error ?? "Authentication failed");
  }
  return { token: data.token, user: data.user };
}

export function useAuth() {
  const [auth, setAuth] = useState<AuthState | null>(() => readStoredAuth());

  const save = useCallback((next: AuthState | null) => {
    setAuth(next);
    try {
      if (next) {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } else {
        window.localStorage.removeItem(STORAGE_KEY);
      }
    } catch {
      // Storage can be blocked; auth still works for this tab.
    }
  }, []);

  const login = useCallback(
    async (email: string, password: string) => {
      const result = await postAuth("/api/auth/login", { email, password });
      save(result);
    },
    [save]
  );

  const signup = useCallback(
    async (email: string, password: string, name: string) => {
      const result = await postAuth("/api/auth/signup", { email, password, name });
      save(result);
    },
    [save]
  );

  const logout = useCallback(() => save(null), [save]);

  return { auth, login, signup, logout };
}
