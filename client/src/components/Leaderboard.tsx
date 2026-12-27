import type { FeedStatus } from "../hooks/useLiveMatch";
import type { LeaderboardEntry } from "../lib/types";

interface LeaderboardProps {
  entries: LeaderboardEntry[];
  status?: FeedStatus;
  error?: string | null;
  onRetry?: () => void;
}

export function Leaderboard({
  entries,
  status = "ready",
  error = null,
  onRetry
}: LeaderboardProps) {
  return (
    <section
      aria-label="Leaderboard"
      className="rounded-2xl border border-stadium-700/80 bg-stadium-900/70 p-4"
    >
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-base font-bold text-white">Leaderboard</h2>
        <p className="text-[11px] text-slate-400">10 exact · 3 adjacent</p>
      </div>

      {status === "loading" ? (
        <div role="status" aria-live="polite" className="mt-4 space-y-2">
          <span className="sr-only">Loading leaderboard…</span>
          <div className="h-12 animate-pulse rounded-xl bg-stadium-800/80" />
          <div className="h-12 animate-pulse rounded-xl bg-stadium-800/60" />
        </div>
      ) : status === "error" ? (
        <div
          role="alert"
          className="mt-4 rounded-xl border border-red-900/70 bg-red-950/30 px-4 py-4 text-center"
        >
          <p className="text-sm font-semibold text-red-200">Could not load leaderboard</p>
          <p className="mt-1 text-xs text-red-300/80">{error ?? "Something went wrong."}</p>
          {onRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className="mt-3 rounded-lg border border-red-400/40 bg-red-500/10 px-3 py-1.5 text-xs font-semibold text-red-100 transition hover:bg-red-500/20"
            >
              Try again
            </button>
          ) : null}
        </div>
      ) : entries.length === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-stadium-700 px-4 py-6 text-center">
          <p className="text-sm font-medium text-slate-300">No predictions scored yet</p>
          <p className="mt-1 text-xs text-slate-500">Scores update when each over ends.</p>
        </div>
      ) : (
        <ol className="mt-4 space-y-2">
          {entries.map((entry) => (
            <li
              key={entry.userId}
              className="flex items-center gap-3 rounded-xl border border-stadium-800 bg-stadium-950/70 px-3 py-2.5"
            >
              <span
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full font-mono text-xs font-bold ${
                  entry.rank === 1
                    ? "bg-volt text-stadium-950"
                    : "bg-stadium-800 text-slate-300"
                }`}
              >
                {entry.rank}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-white">{entry.name}</p>
                <p className="text-[11px] text-slate-500">
                  {entry.scored}/{entry.predictions} scored
                </p>
              </div>
              <span className="shrink-0 font-mono text-base font-black text-volt tabular-nums">
                {entry.score}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
