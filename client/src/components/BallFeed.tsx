import { formatCricketDelivery } from "../lib/liveScore";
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
  return `${ball.runs} run${ball.runs === 1 ? "" : "s"}`;
}

function resultChip(ball: Ball): string {
  if (ball.wicket) {
    return "W";
  }
  if (ball.extra === "wide") {
    return `${ball.runs} wd`;
  }
  if (ball.extra === "no_ball") {
    return `${ball.runs} nb`;
  }
  return String(ball.runs);
}

function chipClass(ball: Ball): string {
  if (ball.wicket) {
    return "bg-red-500/15 text-red-300 border-red-500/40";
  }
  if (ball.runs >= 4) {
    return "bg-emerald-500/15 text-emerald-300 border-emerald-500/40";
  }
  if (ball.extra) {
    return "bg-amber-500/15 text-amber-200 border-amber-500/40";
  }
  return "bg-slate-800 text-slate-200 border-slate-700";
}

export function BallFeed({ balls }: { balls: Ball[] }) {
  return (
    <section aria-label="Ball-by-ball feed" className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 sm:p-5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-base font-semibold text-white">Ball by ball</h2>
        <p className="text-xs text-slate-500">{balls.length > 0 ? `Latest ${balls.length}` : "Live updates"}</p>
      </div>

      {balls.length === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-slate-700 px-4 py-8 text-center">
          <p className="text-sm font-medium text-slate-300">No balls yet</p>
          <p className="mt-1 text-xs text-slate-500">Waiting for the next delivery…</p>
        </div>
      ) : (
        <ul className="mt-4 space-y-2" aria-live="polite" aria-relevant="additions">
          {balls.map((ball) => (
            <li
              key={ball.seq}
              className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2.5"
            >
              <span className="w-10 shrink-0 font-mono text-xs text-slate-500">
                {formatCricketDelivery(ball.over, ball.ball)}
              </span>
              <div className="min-w-0 flex-1">
                <p className={`truncate text-sm font-medium ${ball.wicket ? "text-red-300" : "text-slate-100"}`}>
                  {eventLabel(ball)}
                </p>
                <p className="truncate text-xs text-slate-500">
                  {ball.batter} · {ball.bowler} · #{ball.seq}
                </p>
              </div>
              <span
                className={`shrink-0 rounded-lg border px-2 py-1 text-xs font-bold tabular-nums ${chipClass(ball)}`}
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
