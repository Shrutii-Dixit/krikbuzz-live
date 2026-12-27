import { formatCricketDelivery } from "../lib/liveScore";
import { ballChip, latestOverBalls, type BallChipTone } from "../lib/matchStats";
import type { Ball } from "../lib/types";

const CHIP_CLASS: Record<BallChipTone, string> = {
  wicket: "border-red-300 bg-red-600 text-white",
  wide: "border-amber-300 bg-amber-400 text-stadium-950",
  no_ball: "border-orange-300 bg-orange-500 text-white",
  four: "border-volt bg-volt text-stadium-950 shadow-[0_0_14px_rgba(217,255,74,0.35)]",
  six: "border-violet-300 bg-violet-400 text-stadium-950",
  dot: "border-stadium-700 bg-stadium-900 text-slate-400",
  runs: "border-stadium-600 bg-stadium-700 text-white"
};

export function ThisOver({
  balls,
  loop,
  innings
}: {
  balls: readonly Ball[];
  loop: number;
  innings: number;
}) {
  const latest = latestOverBalls(balls, loop, innings);

  return (
    <section
      aria-label="This over"
      className="rounded-2xl border border-stadium-700/80 bg-stadium-900/70 p-4"
    >
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-bold uppercase tracking-wider text-white">This over</h2>
        <p className="text-[11px] text-slate-400">
          {latest ? `Over ${latest.over}` : "Live deliveries"}
        </p>
      </div>

      {!latest || latest.balls.length === 0 ? (
        <div className="mt-3 rounded-xl border border-dashed border-stadium-700 px-3 py-5 text-center">
          <p className="text-sm font-medium text-slate-300">No balls yet</p>
          <p className="mt-1 text-xs text-slate-500">Chips appear as deliveries arrive.</p>
        </div>
      ) : (
        <>
          <ol aria-label="Deliveries in this over" className="mt-3 flex flex-wrap gap-1.5">
            {latest.balls.map((ball) => {
              const chip = ballChip(ball);
              return (
                <li
                  key={ball.seq}
                  title={`${formatCricketDelivery(ball.over, ball.ball)} · ${chip.description}`}
                >
                  <span
                    className={`inline-flex h-9 min-w-[2.25rem] items-center justify-center rounded-xl border px-2 text-xs font-black tabular-nums ${CHIP_CLASS[chip.tone]}`}
                  >
                    {chip.label}
                    <span className="sr-only"> ({chip.description})</span>
                  </span>
                </li>
              );
            })}
          </ol>
          <p className="mt-3 text-[10px] leading-relaxed text-slate-500">
            <span className="font-bold text-volt">4</span> four ·{" "}
            <span className="font-bold text-violet-300">6</span> six ·{" "}
            <span className="font-bold text-red-300">W</span> wicket ·{" "}
            <span className="font-bold text-amber-300">WD</span> wide ·{" "}
            <span className="font-bold text-orange-300">NB</span> no-ball
          </p>
        </>
      )}
    </section>
  );
}
