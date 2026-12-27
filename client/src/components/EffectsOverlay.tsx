import type { RefObject } from "react";
import type { ActiveEffect } from "../hooks/useMatchEffects";
import { effectOverlayTop } from "../lib/effectsLayout";
import { playerName, teamShortName } from "../lib/presentation";

interface EffectsOverlayProps {
  effect: ActiveEffect | null;
  canvasRef: RefObject<HTMLCanvasElement>;
  headerHeight: number;
}

export function EffectsOverlay({ effect, canvasRef, headerHeight }: EffectsOverlayProps) {
  return (
    <>
      {/* Decorative canvas stays behind the sticky score header and never catches taps. */}
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-30 h-full w-full"
      />

      {effect ? (
        <div
          aria-hidden="true"
          data-testid="effects-overlay"
          className="pointer-events-none fixed inset-x-0 z-30 flex justify-center px-4"
          style={{ top: `${effectOverlayTop(headerHeight)}px` }}
        >
          {effect.kind === "four" ? (
            <div
              className={`effect-banner rounded-2xl border-2 border-volt bg-stadium-950/90 px-6 py-3 shadow-2xl shadow-black/50 ${
                effect.reduced ? "" : "effect-pop"
              }`}
            >
              <p className="text-center text-5xl font-black tracking-tight text-volt">FOUR!</p>
            </div>
          ) : null}

          {effect.kind === "six" ? (
            <div
              className={`effect-banner rounded-3xl border-2 border-volt bg-volt px-8 py-4 shadow-2xl shadow-black/60 ${
                effect.reduced ? "" : "effect-pop"
              }`}
            >
              <p className="text-center text-7xl font-black leading-none tracking-tighter text-stadium-950">
                SIX!
              </p>
            </div>
          ) : null}

          {effect.kind === "wicket" ? (
            <div
              className={`effect-banner rounded-2xl border-2 border-red-300 bg-red-600 px-7 py-4 shadow-2xl shadow-black/60 ${
                effect.reduced ? "" : "effect-pop"
              }`}
            >
              <p className="text-center text-6xl font-black leading-none tracking-tight text-white">
                OUT!
              </p>
            </div>
          ) : null}

          {effect.kind === "fifty" || effect.kind === "hundred" ? (
            <div
              className={`effect-player-card w-[min(20rem,calc(100vw-2rem))] rounded-2xl border-2 border-volt bg-stadium-900/95 p-4 shadow-2xl shadow-black/70 ${
                effect.reduced ? "" : "effect-rise"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="rounded-full bg-volt px-2.5 py-0.5 text-[11px] font-black uppercase tracking-wider text-stadium-950">
                  {effect.kind === "hundred" ? "CENTURY!" : "FIFTY!"}
                </span>
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  {teamShortName(effect.team)}
                </span>
              </div>
              <div className="mt-3 flex items-center gap-3">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-volt/50 bg-volt/10 text-lg font-black text-volt">
                  {teamShortName(effect.team)}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-lg font-bold text-white">
                    {effect.batter ? playerName(effect.batter) : "Batter"}
                  </p>
                  <p className="text-xs text-slate-300">{effect.team}</p>
                </div>
              </div>
              <p className="mt-3 text-sm font-semibold tabular-nums text-volt">
                {effect.runs} runs from {effect.balls} balls
              </p>
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
