import type { BatterStat } from "../lib/matchStats";
import {
  describeOpenTarget,
  matchTitle,
  playerName
} from "../lib/presentation";
import type { MatchState } from "../lib/types";

interface ScoreboardProps {
  match: MatchState;
  flash?: boolean;
  batter?: BatterStat | null;
}

export function Scoreboard({ match, flash = false, batter = null }: ScoreboardProps) {
  const target =
    match.nextOver ??
    (match.openOver !== null
      ? {
          loop: match.loop,
          innings: (match.openInnings === 2 ? 2 : 1) as 1 | 2,
          over: match.openOver
        }
      : null);
  const openLabel = target ? describeOpenTarget(target, match.loop) : "Waiting";

  return (
    <section
      aria-label="Live scoreboard"
      className={`mt-2 rounded-2xl border border-stadium-700/90 bg-stadium-900/95 p-3 shadow-xl shadow-black/30 backdrop-blur ${
        flash ? "score-flash" : ""
      }`}
    >
      <div className="flex items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-[0.12em]">
        <span className="truncate text-volt">{matchTitle()}</span>
        <span className="shrink-0 text-slate-400">
          {match.innings === 1 ? "1st inn" : "2nd inn"} · Loop {match.loop}
        </span>
      </div>

      <div className="mt-1 flex items-end justify-between gap-3">
        <p
          aria-live="polite"
          aria-atomic="true"
          className="text-5xl font-black leading-none tracking-tight text-white tabular-nums sm:text-6xl"
        >
          {match.score.runs}
          <span className="text-stadium-500">/</span>
          {match.score.wickets}
        </p>

        <dl className="grid grid-cols-2 gap-x-3 text-right text-xs">
          <div>
            <dt className="text-[10px] uppercase tracking-wider text-slate-500">Overs</dt>
            <dd className="font-bold text-white tabular-nums">{match.score.overs}</dd>
          </div>
          <div>
            <dt className="text-[10px] uppercase tracking-wider text-slate-500">CRR</dt>
            <dd className="font-bold text-white tabular-nums">
              {match.score.runRate.toFixed(2)}
            </dd>
          </div>
        </dl>
      </div>

      <div className="mt-2 flex items-center justify-between gap-2 border-t border-stadium-800 pt-2 text-[11px]">
        <p className="min-w-0 truncate text-slate-300">
          {batter ? (
            <>
              <span className="text-slate-500">Batting </span>
              <span className="font-semibold text-white">{playerName(batter.batter)}</span>{" "}
              <span className="font-bold text-volt tabular-nums">
                {batter.runs} ({batter.balls})
              </span>
            </>
          ) : (
            <span className="text-slate-500">Waiting for first ball</span>
          )}
        </p>
        <span className="shrink-0 rounded-full border border-volt/40 bg-volt/10 px-2 py-0.5 text-[10px] font-bold text-volt">
          Open: {openLabel}
        </span>
      </div>
    </section>
  );
}
