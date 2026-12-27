import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { AskPanel } from "../components/AskPanel";
import { AuthPanel } from "../components/AuthPanel";
import { BallFeed } from "../components/BallFeed";
import { ChatPanel } from "../components/ChatPanel";
import { CommentaryFeed } from "../components/CommentaryFeed";
import { ConnectionBadge } from "../components/ConnectionBadge";
import { EffectsOverlay } from "../components/EffectsOverlay";
import { Leaderboard } from "../components/Leaderboard";
import { PredictionsPanel } from "../components/PredictionsPanel";
import { Scoreboard } from "../components/Scoreboard";
import { ThisOver } from "../components/ThisOver";
import { useAuth } from "../hooks/useAuth";
import { useLiveMatch } from "../hooks/useLiveMatch";
import { useMatchEffects } from "../hooks/useMatchEffects";
import { currentBatter, describeBallAnnouncement } from "../lib/matchStats";
import type { Ball, OpenTarget } from "../lib/types";

type TabId = "live" | "predict" | "chat" | "ask" | "leaderboard";

const TABS: Array<{ id: TabId; label: string }> = [
  { id: "live", label: "Live" },
  { id: "predict", label: "Predict" },
  { id: "chat", label: "Chat" },
  { id: "ask", label: "Ask" },
  { id: "leaderboard", label: "Leaderboard" }
];

const EMPTY_BALLS: Ball[] = [];

function LoadingState() {
  return (
    <div role="status" aria-live="polite" className="space-y-3">
      <span className="sr-only">Loading live match…</span>
      <div className="animate-pulse rounded-2xl border border-stadium-800 bg-stadium-900/80 p-4">
        <div className="h-3 w-28 rounded bg-stadium-800" />
        <div className="mt-3 h-12 w-36 rounded bg-stadium-800" />
        <div className="mt-4 h-3 w-48 rounded bg-stadium-800" />
      </div>
      <div className="animate-pulse rounded-2xl border border-stadium-800 bg-stadium-900/60 p-4">
        <div className="h-4 w-24 rounded bg-stadium-800" />
        <div className="mt-4 flex gap-2">
          {[0, 1, 2, 3, 4].map((item) => (
            <div key={item} className="h-9 flex-1 rounded-xl bg-stadium-800/80" />
          ))}
        </div>
        <div className="mt-4 h-16 rounded-xl bg-stadium-800/60" />
      </div>
    </div>
  );
}

function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <section
      role="alert"
      className="rounded-2xl border border-red-900/70 bg-red-950/30 p-5 text-center"
    >
      <h2 className="text-base font-bold text-red-200">Could not load the match</h2>
      <p className="mt-1 text-sm text-red-300/80">{message}</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-4 rounded-xl bg-volt px-4 py-2.5 text-sm font-black text-stadium-950 transition hover:bg-volt-soft"
      >
        Try again
      </button>
    </section>
  );
}

export default function HomePage() {
  const [activeTab, setActiveTab] = useState<TabId>("live");
  const [showAuth, setShowAuth] = useState(false);
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine
  );
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const headerRef = useRef<HTMLElement | null>(null);
  const [headerHeight, setHeaderHeight] = useState(0);

  const {
    match,
    balls,
    leaderboard,
    leaderboardStatus,
    leaderboardError,
    chatMessages,
    chatStatus,
    chatError,
    commentary,
    commentaryStatus,
    commentaryError,
    liveBall,
    status,
    error,
    reload,
    addChatMessage
  } = useLiveMatch("demo");
  const { auth, login, signup, logout } = useAuth();

  const loopBalls = match?.loopBalls ?? EMPTY_BALLS;
  const batter = match ? currentBatter(loopBalls, match.loop, match.innings) : null;
  const target: OpenTarget | null = match
    ? match.nextOver ??
      (match.openOver !== null
        ? {
            loop: match.loop,
            innings: (match.openInnings === 2 ? 2 : 1) as 1 | 2,
            over: match.openOver
          }
        : null)
    : null;

  const { effect, scoreFlash, canvasRef } = useMatchEffects(liveBall, loopBalls);

  useEffect(() => {
    const handleOnline = () => setOnline(true);
    const handleOffline = () => setOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  // Keep celebration overlays below the sticky score header as its height changes.
  useEffect(() => {
    const header = headerRef.current;
    if (!header) {
      return;
    }
    const updateHeight = () => setHeaderHeight(header.getBoundingClientRect().height);
    updateHeight();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", updateHeight);
      return () => window.removeEventListener("resize", updateHeight);
    }
    const observer = new ResizeObserver(updateHeight);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (auth) {
      setShowAuth(false);
    }
  }, [auth]);

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number): void => {
    let nextIndex = index;
    if (event.key === "ArrowRight") {
      nextIndex = (index + 1) % TABS.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (index - 1 + TABS.length) % TABS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = TABS.length - 1;
    } else {
      return;
    }
    event.preventDefault();
    setActiveTab(TABS[nextIndex].id);
    tabRefs.current[nextIndex]?.focus();
  };

  const displayStatus = !online && match ? "error" : status;
  const announcement = liveBall ? describeBallAnnouncement(liveBall.ball) : "";

  return (
    <main className="stadium-bg min-h-screen text-slate-50">
      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </p>

      <div className="mx-auto flex min-h-screen w-full max-w-md flex-col sm:max-w-2xl">
        <header
          ref={headerRef}
          className="sticky top-0 z-40 border-b border-stadium-800/90 bg-stadium-950/95 px-3 pb-2.5 pt-2 backdrop-blur"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[10px] font-black uppercase tracking-[0.22em] text-volt">
                Krikbuzz Live
              </p>
              <h1 className="truncate text-sm font-bold text-white">Match centre</h1>
            </div>
            <div className="flex items-center gap-1.5">
              <ConnectionBadge status={displayStatus} />
              {auth ? (
                <>
                  <span className="max-w-[64px] truncate text-[11px] font-medium text-slate-300">
                    {auth.user.name}
                  </span>
                  <button
                    type="button"
                    onClick={logout}
                    className="rounded-lg border border-stadium-600 bg-stadium-800 px-2 py-1.5 text-[10px] font-bold text-slate-100 transition hover:bg-stadium-700"
                  >
                    Log out
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowAuth((value) => !value)}
                  aria-expanded={showAuth}
                  className="rounded-lg bg-volt px-2.5 py-1.5 text-[10px] font-black text-stadium-950 transition hover:bg-volt-soft"
                >
                  Log in
                </button>
              )}
            </div>
          </div>

          {match ? (
            <Scoreboard match={match} flash={scoreFlash} batter={batter} />
          ) : (
            <div
              aria-hidden="true"
              className="mt-2 h-[107px] animate-pulse rounded-2xl border border-stadium-800 bg-stadium-900/70"
            />
          )}
        </header>

        <div className="flex-1 space-y-3 px-3 pb-10 pt-3">
          {!online ? (
            <p
              role="status"
              className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-100"
            >
              You&apos;re offline. Showing the last saved scorecard.
            </p>
          ) : null}

          {showAuth && !auth ? (
            <AuthPanel
              auth={auth}
              onLogin={login}
              onSignup={signup}
              onLogout={logout}
              onClose={() => setShowAuth(false)}
            />
          ) : null}

          {status === "loading" && !match ? (
            <LoadingState />
          ) : !match ? (
            <ErrorState message={error ?? "Something went wrong."} onRetry={reload} />
          ) : (
            <>
              <div
                role="tablist"
                aria-label="Match sections"
                className="grid grid-cols-5 gap-1 rounded-2xl border border-stadium-700/80 bg-stadium-900/85 p-1"
              >
                {TABS.map((tab, index) => {
                  const selected = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      ref={(element) => {
                        tabRefs.current[index] = element;
                      }}
                      id={`tab-${tab.id}`}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      aria-controls={`panel-${tab.id}`}
                      tabIndex={selected ? 0 : -1}
                      onClick={() => setActiveTab(tab.id)}
                      onKeyDown={(event) => onTabKeyDown(event, index)}
                      className={`rounded-xl px-1 py-2 text-[10px] font-bold leading-tight transition sm:text-xs ${
                        selected
                          ? "bg-volt text-stadium-950 shadow-lg shadow-black/20"
                          : "text-slate-300 hover:bg-stadium-800 hover:text-white"
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <div
                id="panel-live"
                role="tabpanel"
                aria-labelledby="tab-live"
                hidden={activeTab !== "live"}
                tabIndex={0}
                className="space-y-3"
              >
                <ThisOver balls={loopBalls} loop={match.loop} innings={match.innings} />
                <CommentaryFeed
                  entries={commentary}
                  status={commentaryStatus}
                  error={commentaryError}
                  onRetry={reload}
                />
                <BallFeed balls={balls} />
              </div>

              <div
                id="panel-predict"
                role="tabpanel"
                aria-labelledby="tab-predict"
                hidden={activeTab !== "predict"}
                tabIndex={0}
                className="space-y-3"
              >
                <PredictionsPanel
                  matchId="demo"
                  target={target}
                  currentLoop={match.loop}
                  token={auth?.token ?? null}
                  onUnauthorized={logout}
                />
              </div>

              <div
                id="panel-chat"
                role="tabpanel"
                aria-labelledby="tab-chat"
                hidden={activeTab !== "chat"}
                tabIndex={0}
                className="space-y-3"
              >
                <ChatPanel
                  matchId="demo"
                  token={auth?.token ?? null}
                  messages={chatMessages}
                  status={chatStatus}
                  error={chatError}
                  onRetry={reload}
                  onMessage={addChatMessage}
                  onUnauthorized={logout}
                />
              </div>

              <div
                id="panel-ask"
                role="tabpanel"
                aria-labelledby="tab-ask"
                hidden={activeTab !== "ask"}
                tabIndex={0}
                className="space-y-3"
              >
                <AskPanel
                  matchId="demo"
                  token={auth?.token ?? null}
                  onUnauthorized={logout}
                />
              </div>

              <div
                id="panel-leaderboard"
                role="tabpanel"
                aria-labelledby="tab-leaderboard"
                hidden={activeTab !== "leaderboard"}
                tabIndex={0}
                className="space-y-3"
              >
                <Leaderboard
                  entries={leaderboard}
                  status={leaderboardStatus}
                  error={leaderboardError}
                  onRetry={reload}
                />
              </div>
            </>
          )}
        </div>
      </div>

      <EffectsOverlay effect={effect} canvasRef={canvasRef} headerHeight={headerHeight} />
    </main>
  );
}
