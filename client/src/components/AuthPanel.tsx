import { useState, type FormEvent } from "react";
import type { AuthState } from "../lib/types";

interface AuthPanelProps {
  auth: AuthState | null;
  onLogin: (email: string, password: string) => Promise<void>;
  onSignup: (email: string, password: string, name: string) => Promise<void>;
  onLogout: () => void;
}

export function AuthPanel({ auth, onLogin, onSignup, onLogout }: AuthPanelProps) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (auth) {
    return (
      <section
        aria-label="Account"
        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/60 px-4 py-3"
      >
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-white">{auth.user.name}</p>
          <p className="truncate text-xs text-slate-400">
            {auth.user.email} · {auth.user.role}
          </p>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="shrink-0 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
        >
          Log out
        </button>
      </section>
    );
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      if (mode === "signup") {
        await onSignup(email, password, name);
      } else {
        await onLogin(email, password);
      }
      setPassword("");
      setName("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Authentication failed");
    } finally {
      setPending(false);
    }
  };

  return (
    <section
      aria-label="Sign in or sign up"
      className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-white">Play along</h2>
        <div className="flex rounded-lg border border-slate-700 bg-slate-950 p-0.5 text-xs">
          <button
            type="button"
            onClick={() => {
              setMode("login");
              setError(null);
            }}
            className={`rounded-md px-2.5 py-1 font-semibold transition ${
              mode === "login" ? "bg-emerald-500/20 text-emerald-200" : "text-slate-400"
            }`}
          >
            Log in
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("signup");
              setError(null);
            }}
            className={`rounded-md px-2.5 py-1 font-semibold transition ${
              mode === "signup" ? "bg-emerald-500/20 text-emerald-200" : "text-slate-400"
            }`}
          >
            Sign up
          </button>
        </div>
      </div>

      <form onSubmit={(event) => void handleSubmit(event)} className="mt-3 space-y-3">
        {mode === "signup" ? (
          <div>
            <label htmlFor="auth-name" className="mb-1 block text-xs text-slate-400">
              Name
            </label>
            <input
              id="auth-name"
              type="text"
              required
              maxLength={80}
              value={name}
              onChange={(event) => setName(event.target.value)}
              autoComplete="name"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none"
              placeholder="Your display name"
            />
          </div>
        ) : null}

        <div>
          <label htmlFor="auth-email" className="mb-1 block text-xs text-slate-400">
            Email
          </label>
          <input
            id="auth-email"
            type="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            autoComplete="email"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none"
            placeholder="you@example.com"
          />
        </div>

        <div>
          <label htmlFor="auth-password" className="mb-1 block text-xs text-slate-400">
            Password
          </label>
          <input
            id="auth-password"
            type="password"
            required
            minLength={mode === "signup" ? 6 : 1}
            maxLength={100}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete={mode === "signup" ? "new-password" : "current-password"}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none"
            placeholder={mode === "signup" ? "At least 6 characters" : "Your password"}
          />
        </div>

        {error ? (
          <p role="alert" className="text-xs text-red-300">
            {error}
          </p>
        ) : null}

        <button
          type="submit"
          disabled={pending}
          className="w-full rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-emerald-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
        >
          {pending ? "Please wait…" : mode === "signup" ? "Create account" : "Log in"}
        </button>
      </form>
    </section>
  );
}
