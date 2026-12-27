import { useEffect, useState } from "react";
import type { Bucket, OpenTarget } from "../lib/types";

interface PredictionsPanelProps {
  matchId: string;
  target: OpenTarget | null;
  currentLoop: number;
  token: string | null;
  onUnauthorized?: () => void;
}

const BUCKET_OPTIONS: Array<{ value: Bucket; label: string }> = [
  { value: "0-5", label: "0–5 runs" },
  { value: "6-10", label: "6–10 runs" },
  { value: "11+", label: "11+ runs" }
];

function targetLabel(target: OpenTarget, currentLoop: number): string {
  const innings = target.innings === 1 ? "1st innings" : "2nd innings";
  if (target.loop > currentLoop) {
    return `Next loop · ${innings} · Over ${target.over}`;
  }
  return `${innings} · Over ${target.over}`;
}

export function PredictionsPanel({
  matchId,
  target,
  currentLoop,
  token,
  onUnauthorized
}: PredictionsPanelProps) {
  const [submitting, setSubmitting] = useState<Bucket | null>(null);
  const [lockedKey, setLockedKey] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const targetKey = target ? `${target.loop}:${target.innings}:${target.over}` : null;

  useEffect(() => {
    setMessage(null);
    setError(null);
    setSubmitting(null);
  }, [targetKey]);

  const locked = !target || !token || lockedKey === targetKey;
  const label = target ? targetLabel(target, currentLoop) : "Waiting for next over…";

  const predict = async (bucket: Bucket): Promise<void> => {
    if (!target || !token || locked) {
      return;
    }
    setSubmitting(bucket);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch(`/api/matches/${encodeURIComponent(matchId)}/predictions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          innings: target.innings,
          over: target.over,
          bucket
        })
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (response.ok) {
        setLockedKey(targetKey);
        setMessage(`Saved: ${bucket} runs. It will score when the over ends.`);
        return;
      }
      if (response.status === 401) {
        onUnauthorized?.();
        setError("Session expired. Please log in again.");
        return;
      }
      if (response.status === 409) {
        // 409 means duplicate or the over already started; lock this target until it moves.
        setLockedKey(targetKey);
        setError(data.error ?? "This over is locked or already predicted.");
        return;
      }
      setError(data.error ?? "Could not save prediction.");
    } catch {
      setError("Network error. Try again.");
    } finally {
      setSubmitting(null);
    }
  };

  return (
    <section
      aria-label="Over prediction"
      className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 sm:p-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-white">Predict next over</h2>
          <p className="mt-1 text-xs text-slate-400">{label}</p>
        </div>
        <span
          className={`shrink-0 rounded-full border px-2.5 py-1 text-xs font-semibold ${
            locked
              ? "border-slate-700 bg-slate-800 text-slate-400"
              : "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
          }`}
        >
          {locked ? "Locked" : "Open"}
        </span>
      </div>

      <div className="mt-4 grid grid-cols-3 gap-2">
        {BUCKET_OPTIONS.map((option) => (
          <button
            key={option.value}
            type="button"
            disabled={locked || submitting !== null}
            onClick={() => void predict(option.value)}
            className="rounded-xl border border-slate-700 bg-slate-950 px-2 py-3 text-xs font-semibold text-slate-100 transition hover:border-emerald-500/60 hover:bg-emerald-500/10 disabled:cursor-not-allowed disabled:border-slate-800 disabled:bg-slate-900 disabled:text-slate-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 sm:text-sm"
          >
            {submitting === option.value ? "Saving…" : option.label}
          </button>
        ))}
      </div>

      {!token ? (
        <p className="mt-3 text-xs text-slate-500">Log in or sign up to predict the next over.</p>
      ) : null}
      {message ? (
        <p role="status" className="mt-3 text-xs font-medium text-emerald-300">
          {message}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-3 text-xs font-medium text-red-300">
          {error}
        </p>
      ) : null}
    </section>
  );
}
