import { formatCricketDelivery } from "../lib/liveScore";
import { playerName } from "../lib/presentation";
import type { Ball } from "../lib/types";

function eventLabel(ball: Ball): string {
  if (ball.wicket) {
    return "Wicket";
  }
  if (ball.extra === "wide") {
    return "Wide";
  }
  if (ball.extra === "no_ball") {
    return "No ball";
  }
  if (ball.runs === 0) {
    return "Dot ball";
  }
  if (ball.runs === 4) {
    return "Four";
  }
  if (ball.runs === 6) {
    return "Six";
  }
  return `${ball.runs} run${ball.runs === 1 ? "" : "s"}`;
}

function resultChip(ball: Ball): string {
  if (ball.wicket) {
    return "W";
  }
  if (ball.extra === "wide") {
    return "WD";
  }
  if (ball.extra === "no_ball") {
    return "NB";
  }
  return String(ball.runs);
}

function chipClass(ball: Ball): string {
  if (ball.wicket) {
    return "bg-red-600 text-white border-red-300";
  }
  if (ball.extra === "wide") {
    return "bg-amber-400 text-stadium-950 border-amber-300";
  }
  if (ball.extra === "no_ball") {
    return "bg-orange-500 text-white border-orange-300";
  }
  if (ball.runs === 6) {
    return "bg-violet-400 text-stadium-950 border-violet-300";
  }
  if (ball.runs === 4) {
    return "bg-volt text-stadium-950 border-volt";
  }
  return "bg-stadium-800 text-slate-200 border-stadium-700";
}

export function BallFeed({ balls }: { balls: Ball[] }) {
  return (
    <section
      aria-label="Ball-by-ball feed"
      className="rounded-2xl border border-stadium-700/80 bg-stadium-900/70 p-4"
    >
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-base font-bold text-white">Ball by ball</h2>
        <p className="text-[11px] text-slate-400">
          {balls.length > 0 ? `Latest ${balls.length}` : "Live updates"}
        </p>
      </div>

      {balls.length === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-stadium-700 px-4 py-8 text-center">
          <p className="text-sm font-medium text-slate-300">No balls yet</p>
          <p className="mt-1 text-xs text-slate-500">Waiting for the next delivery…</p>
        </div>
      ) : (
        <ul className="mt-4 space-y-2" aria-live="polite" aria-relevant="additions">
          {balls.map((ball) => (
            <li
              key={ball.seq}
              className="flex items-center gap-3 rounded-xl border border-stadium-800 bg-stadium-950/70 px-3 py-2.5"
            >
              <span className="w-9 shrink-0 font-mono text-xs text-slate-500">
                {formatCricketDelivery(ball.over, ball.ball)}
              </span>
              <div className="min-w-0 flex-1">
                <p
                  className={`truncate text-sm font-semibold ${
                    ball.wicket ? "text-red-300" : "text-slate-100"
                  }`}
                >
                  {eventLabel(ball)}
                </p>
                <p className="truncate text-[11px] text-slate-500">
                  {playerName(ball.batter)} · {playerName(ball.bowler)}
                </p>
              </div>
              <span
                className={`inline-flex h-8 min-w-[2rem] shrink-0 items-center justify-center rounded-lg border px-1.5 text-xs font-black tabular-nums ${chipClass(ball)}`}
              >
                {resultChip(ball)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
