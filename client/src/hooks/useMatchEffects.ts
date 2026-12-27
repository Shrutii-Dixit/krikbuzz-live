import confetti from "canvas-confetti";
import { useCallback, useEffect, useRef, useState } from "react";
import { celebrationForBall, type CelebrationKind } from "../lib/matchStats";
import { teamForInnings } from "../lib/presentation";
import type { Ball } from "../lib/types";
import type { LiveBallEvent } from "./useLiveMatch";

export interface ActiveEffect {
  id: number;
  kind: CelebrationKind;
  batter?: string;
  runs?: number;
  balls?: number;
  team: string;
  reduced: boolean;
}

const ACCENT = "#d9ff4a";
const EFFECT_DURATION_MS: Record<CelebrationKind, number> = {
  four: 900,
  six: 1200,
  wicket: 1200,
  fifty: 1500,
  hundred: 1800
};

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function useMatchEffects(liveBall: LiveBallEvent | null, loopBalls: readonly Ball[]) {
  const [effect, setEffect] = useState<ActiveEffect | null>(null);
  const [scoreFlash, setScoreFlash] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const confettiRef = useRef<ReturnType<typeof confetti.create> | null>(null);
  const timersRef = useRef<number[]>([]);
  const effectIdRef = useRef(0);
  const handledSeqRef = useRef<number | null>(null);

  const clearTimers = useCallback(() => {
    for (const timer of timersRef.current) {
      window.clearTimeout(timer);
    }
    timersRef.current = [];
  }, []);

  const stopVisuals = useCallback(() => {
    clearTimers();
    confettiRef.current?.reset();
  }, [clearTimers]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    const instance = confetti.create(canvas, { resize: true, useWorker: false });
    confettiRef.current = instance;
    return () => {
      clearTimers();
      instance.reset();
      confettiRef.current = null;
    };
  }, [clearTimers]);

  const schedule = useCallback((delay: number, callback: () => void) => {
    const timer = window.setTimeout(() => {
      timersRef.current = timersRef.current.filter((item) => item !== timer);
      callback();
    }, delay);
    timersRef.current.push(timer);
  }, []);

  useEffect(() => {
    if (!liveBall) {
      return;
    }
    if (handledSeqRef.current === liveBall.seq) {
      return;
    }
    handledSeqRef.current = liveBall.seq;

    const celebration = celebrationForBall(loopBalls, liveBall.ball);
    if (!celebration) {
      return;
    }

    // Never stack: replace any running effect and clear its timers/confetti first.
    stopVisuals();
    const reduced = prefersReducedMotion();
    const id = effectIdRef.current + 1;
    effectIdRef.current = id;
    const team = teamForInnings(liveBall.ball.innings);
    const nextEffect: ActiveEffect = { id, team, reduced, ...celebration };
    setEffect(nextEffect);

    if (celebration.kind === "four" || celebration.kind === "six") {
      setScoreFlash(true);
    } else {
      setScoreFlash(false);
    }

    const finish = (): void => {
      if (effectIdRef.current === id) {
        confettiRef.current?.reset();
        setEffect(null);
        setScoreFlash(false);
      }
    };
    schedule(EFFECT_DURATION_MS[celebration.kind], finish);

    const instance = confettiRef.current;
    if (reduced || !instance) {
      return;
    }

    const base = {
      colors: [ACCENT, "#ecff99", "#ffffff"],
      disableForReducedMotion: true,
      zIndex: 30
    };

    if (celebration.kind === "six") {
      void instance({
        ...base,
        particleCount: 90,
        spread: 78,
        startVelocity: 42,
        scalar: 1.05,
        origin: { x: 0.5, y: 0.58 }
      });
      return;
    }

    if (celebration.kind === "fifty" || celebration.kind === "hundred") {
      const big = celebration.kind === "hundred";
      const bursts = big
        ? [
            [0, 0.25, 0.42],
            [0, 0.75, 0.42],
            [240, 0.5, 0.5],
            [480, 0.3, 0.35],
            [480, 0.7, 0.35],
            [760, 0.5, 0.58]
          ]
        : [
            [0, 0.3, 0.42],
            [260, 0.7, 0.42],
            [560, 0.5, 0.52]
          ];

      for (const [delay, x, y] of bursts) {
        schedule(delay, () => {
          if (effectIdRef.current !== id || !confettiRef.current) {
            return;
          }
          void confettiRef.current({
            ...base,
            particleCount: big ? 65 : 45,
            spread: 360,
            startVelocity: big ? 36 : 30,
            scalar: big ? 1.15 : 0.95,
            gravity: 0.9,
            ticks: big ? 120 : 100,
            origin: { x, y }
          });
        });
      }
    }
  }, [liveBall, loopBalls, schedule, stopVisuals]);

  return { effect, scoreFlash, canvasRef };
}
