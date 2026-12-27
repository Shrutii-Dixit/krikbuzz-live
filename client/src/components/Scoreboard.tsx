import type { MatchState } from "../lib/types";

export function Scoreboard({ match }: { match: MatchState }) {
  const inningsLabel = match.innings === 1 ? "1st innings" : "2nd innings";
  const target = match.nextOver ?? {
    loop: match.loop,
    innings: (match.openInnings === 2 ? 2 : 1) as 1 | 2,
    over: match.openOver ?? 1
  };
  const nextLabel =
    target.loop > match.loop
      ? `Next loop · Over ${target.over}`
      : `${target.innings === 1 ? "1st" : "2nd"} innings · Over ${target.over}`;

  return (
    <section
      aria-label="Live scoreboard"
      className="rounded-2xl border border-emerald-900/70 bg-slate-900/80 p-5 shadow-lg shadow-black/20"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-xs font-semibold uppercase tracking-[0.18em] text-emerald-400">
            {match.name}
          </p>
          <p className="mt-1 text-sm text-slate-400">
            Loop {match.loop} · {inningsLabel}
          </p>
        </div>
        <span className="shrink-0 rounded-full bg-slate-800 px-3 py-1 text-xs font-medium text-slate-300">
          Open: {nextLabel}
        </span>
      </div>

      <div className="mt-5 flex items-end justify-between gap-4">
        <div>
          <p
            aria-live="polite"
            className="text-5xl font-bold tracking-tight text-white tabular-nums sm:text-6xl"
          >
            {match.score.runs}
            <span className="text-slate-500">/</span>
            {match.score.wickets}
          </p>
          <p className="mt-1 text-xs uppercase tracking-wider text-slate-500">Runs / wickets</p>
        </div>

        <dl className="grid grid-cols-2 gap-x-5 gap-y-1 text-right text-sm">
          <div>
            <dt className="text-xs text-slate-500">Overs</dt>
            <dd className="font-semibold text-slate-100 tabular-nums">{match.score.overs}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Run rate</dt>
            <dd className="font-semibold text-slate-100 tabular-nums">
              {match.score.runRate.toFixed(2)}
            </dd>
          </div>
        </dl>
      </div>
    </section>
  );
}
