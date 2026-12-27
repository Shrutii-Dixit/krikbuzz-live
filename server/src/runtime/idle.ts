// Pause all background database work after five idle minutes so Neon can
// auto-suspend and stay inside its free 100 CU-hours/month allowance.
export const IDLE_PAUSE_AFTER_MS = 5 * 60 * 1000;

export interface IdleControllerOptions {
  idleMs?: number;
  onPause?: () => void | Promise<void>;
  onResume?: () => void | Promise<void>;
  now?: () => number;
}

export interface IdleController {
  beginRequest: () => void;
  endRequest: () => void;
  watcherJoined: () => void;
  watcherLeft: () => void;
  isPaused: () => boolean;
  watcherCount: () => number;
  flush: () => Promise<void>;
  dispose: () => void;
}

export function createIdleController(options: IdleControllerOptions = {}): IdleController {
  const idleMs = options.idleMs ?? IDLE_PAUSE_AFTER_MS;
  const now = options.now ?? Date.now;

  let paused = false;
  let disposed = false;
  let watchers = 0;
  let activeRequests = 0;
  let lastActivityAt = now();
  let timer: NodeJS.Timeout | null = null;
  let transitions: Promise<void> = Promise.resolve();

  const clearTimer = (): void => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const runTransition = (task: () => void | Promise<void>): void => {
    transitions = transitions
      .then(task)
      .then(
        () => undefined,
        (error: unknown) => {
          console.error(
            "Idle controller transition failed:",
            error instanceof Error ? error.message : error
          );
        }
      );
  };

  const scheduleIdle = (): void => {
    clearTimer();
    if (disposed || paused || watchers > 0 || activeRequests > 0) {
      return;
    }
    const delay = Math.max(0, idleMs - (now() - lastActivityAt));
    timer = setTimeout(() => {
      timer = null;
      if (disposed || paused || watchers > 0 || activeRequests > 0) {
        return;
      }
      paused = true;
      runTransition(() => options.onPause?.());
    }, delay);
    // Do not keep the process alive just for the idle timer.
    timer.unref?.();
  };

  const resumeIfPaused = (): void => {
    if (!paused || disposed) {
      return;
    }
    paused = false;
    runTransition(() => options.onResume?.());
  };

  // Start the idle countdown immediately; server boot itself counts as activity time.
  scheduleIdle();

  return {
    beginRequest() {
      lastActivityAt = now();
      activeRequests += 1;
      clearTimer();
      resumeIfPaused();
    },
    endRequest() {
      lastActivityAt = now();
      activeRequests = Math.max(0, activeRequests - 1);
      scheduleIdle();
    },
    watcherJoined() {
      lastActivityAt = now();
      watchers += 1;
      clearTimer();
      resumeIfPaused();
    },
    watcherLeft() {
      lastActivityAt = now();
      watchers = Math.max(0, watchers - 1);
      scheduleIdle();
    },
    isPaused() {
      return paused;
    },
    watcherCount() {
      return watchers;
    },
    flush() {
      return transitions;
    },
    dispose() {
      disposed = true;
      clearTimer();
    }
  };
}
