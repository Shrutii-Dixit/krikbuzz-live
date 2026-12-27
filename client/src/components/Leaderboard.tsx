import type { LeaderboardEntry } from "../lib/types";

export function Leaderboard({ entries }: { entries: LeaderboardEntry[] }) {
  return (
    <section
      aria-label="Leaderboard"
      className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 sm:p-5"
    >
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-base font-semibold text-white">Leaderboard</h2>
        <p className="text-xs text-slate-500">10 exact · 3 adjacent</p>
      </div>

      {entries.length === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-slate-700 px-4 py-6 text-center">
          <p className="text-sm font-medium text-slate-300">No predictions scored yet</p>
          <p className="mt-1 text-xs text-slate-500">Scores update when each over ends.</p>
        </div>
      ) : (
        <ol className="mt-4 space-y-2">
          {entries.map((entry) => (
            <li
              key={entry.userId}
              className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2.5"
            >
              <span className="w-6 shrink-0 text-center font-mono text-xs text-slate-500">
                {entry.rank}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-slate-100">{entry.name}</p>
                <p className="text-xs text-slate-500">
                  {entry.scored}/{entry.predictions} scored
                </p>
              </div>
              <span className="shrink-0 font-mono text-sm font-bold text-emerald-300">
                {entry.score}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
