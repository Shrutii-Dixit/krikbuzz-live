import { useEffect, useState } from "react";
import {
  describeOpenTarget,
  targetKey as buildTargetKey
} from "../lib/presentation";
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

  const currentKey = buildTargetKey(target);

  useEffect(() => {
    setMessage(null);
    setError(null);
    setSubmitting(null);
  }, [currentKey]);

  // "Locked" means the over started or this fan already predicted it. A missing
  // login is a separate hint, so the panel agrees with the header at loop end.
  const overLocked = !target || lockedKey === currentKey;
  const label = target ? describeOpenTarget(target, currentLoop) : "Waiting for next over…";
  const statusLabel = !target ? "Waiting" : overLocked ? "Locked" : "Open";

  const predict = async (bucket: Bucket): Promise<void> => {
    if (!target || !token || overLocked || submitting !== null) {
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
        setLockedKey(currentKey);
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
        setLockedKey(currentKey);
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
      className="rounded-2xl border border-stadium-700/80 bg-stadium-900/70 p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-bold text-white">Predict next over</h2>
          <p className="mt-1 text-xs text-slate-300">Next over: {label}</p>
        </div>
        <span
          className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-bold ${
            statusLabel === "Open"
              ? "border-volt/50 bg-volt/10 text-volt"
              : "border-stadium-700 bg-stadium-800 text-slate-400"
          }`}
        >
          {statusLabel}
        </span>
      </div>

      <div className="mt-4 grid grid-cols-3 gap-2">
        {BUCKET_OPTIONS.map((option) => (
          <button
            key={option.value}
            type="button"
            disabled={!target || !token || overLocked || submitting !== null}
            onClick={() => void predict(option.value)}
            className="rounded-xl border border-stadium-600 bg-stadium-950 px-2 py-3 text-xs font-semibold text-slate-100 transition hover:border-volt/70 hover:bg-volt/10 disabled:cursor-not-allowed disabled:border-stadium-800 disabled:bg-stadium-900 disabled:text-slate-500 sm:text-sm"
          >
            {submitting === option.value ? "Saving…" : option.label}
          </button>
        ))}
      </div>

      {!token ? (
        <p className="mt-3 rounded-xl border border-stadium-800 bg-stadium-950 px-3 py-2 text-xs text-slate-400">
          Log in or sign up above to predict the next over and join the leaderboard.
        </p>
      ) : null}
      {message ? (
        <p role="status" className="mt-3 text-xs font-semibold text-volt">
          {message}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-3 text-xs font-semibold text-red-300">
          {error}
        </p>
      ) : null}
    </section>
  );
}
