import type { CommentaryEntry } from "../lib/types";
import type { FeedStatus } from "../hooks/useLiveMatch";

interface CommentaryFeedProps {
  entries: CommentaryEntry[];
  status: FeedStatus;
  error: string | null;
  onRetry: () => void;
}

export function CommentaryFeed({ entries, status, error, onRetry }: CommentaryFeedProps) {
  const newestFirst = [...entries].reverse();

  return (
    <section
      aria-label="Over commentary"
      className="rounded-2xl border border-stadium-700/80 bg-stadium-900/70 p-4"
    >
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-base font-bold text-white">Over commentary</h2>
        <p className="text-[11px] text-slate-400">After every over</p>
      </div>

      {status === "loading" ? (
        <div role="status" aria-live="polite" className="mt-4 space-y-2">
          <span className="sr-only">Loading commentary…</span>
          <div className="h-16 animate-pulse rounded-xl bg-stadium-800/70" />
          <div className="h-16 animate-pulse rounded-xl bg-stadium-800/50" />
        </div>
      ) : status === "error" ? (
        <div
          role="alert"
          className="mt-4 rounded-xl border border-red-900/70 bg-red-950/30 px-4 py-4 text-center"
        >
          <p className="text-sm font-semibold text-red-200">Could not load commentary</p>
          <p className="mt-1 text-xs text-red-300/80">{error ?? "Something went wrong."}</p>
          <button
            type="button"
            onClick={onRetry}
            className="mt-3 rounded-lg border border-red-400/40 bg-red-500/10 px-3 py-1.5 text-xs font-semibold text-red-100 transition hover:bg-red-500/20"
          >
            Try again
          </button>
        </div>
      ) : newestFirst.length === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-stadium-700 px-4 py-6 text-center">
          <p className="text-sm font-medium text-slate-300">No commentary yet</p>
          <p className="mt-1 text-xs text-slate-500">
            The first summary appears when the first over ends.
          </p>
        </div>
      ) : (
        <ol aria-live="polite" className="mt-4 space-y-2">
          {newestFirst.map((entry) => (
            <li
              key={`${entry.matchId}:${entry.loop}:${entry.innings}:${entry.over}:${entry.id}`}
              className="rounded-xl border border-stadium-800 bg-stadium-950/70 px-3 py-2.5"
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-volt">
                  Innings {entry.innings} · Over {entry.over}
                </span>
              </div>
              {/* Plain text only; React escapes the stored commentary string. */}
              <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-100">
                {entry.text}
              </p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
