import { AskPanel } from "../components/AskPanel";
import { AuthPanel } from "../components/AuthPanel";
import { BallFeed } from "../components/BallFeed";
import { ChatPanel } from "../components/ChatPanel";
import { CommentaryFeed } from "../components/CommentaryFeed";
import { ConnectionBadge } from "../components/ConnectionBadge";
import { Leaderboard } from "../components/Leaderboard";
import { PredictionsPanel } from "../components/PredictionsPanel";
import { Scoreboard } from "../components/Scoreboard";
import { useAuth } from "../hooks/useAuth";
import { useLiveMatch } from "../hooks/useLiveMatch";
import type { OpenTarget } from "../lib/types";

function LoadingState() {
  return (
    <div role="status" aria-live="polite" className="space-y-4">
      <span className="sr-only">Loading live match…</span>
      <div className="animate-pulse rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
        <div className="h-3 w-24 rounded bg-slate-800" />
        <div className="mt-3 h-12 w-36 rounded bg-slate-800" />
        <div className="mt-4 h-3 w-48 rounded bg-slate-800" />
      </div>
      <div className="animate-pulse rounded-2xl border border-slate-800 bg-slate-900/50 p-4">
        <div className="h-4 w-28 rounded bg-slate-800" />
        <div className="mt-4 space-y-2">
          <div className="h-14 rounded-xl bg-slate-800/80" />
          <div className="h-14 rounded-xl bg-slate-800/60" />
        </div>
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
      <h2 className="text-base font-semibold text-red-200">Could not load the match</h2>
      <p className="mt-1 text-sm text-red-300/80">{message}</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-4 rounded-lg border border-red-400/40 bg-red-500/10 px-4 py-2 text-sm font-semibold text-red-100 transition hover:bg-red-500/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-300"
      >
        Try again
      </button>
    </section>
  );
}

export default function HomePage() {
  const {
    match,
    balls,
    leaderboard,
    chatMessages,
    chatStatus,
    chatError,
    commentary,
    commentaryStatus,
    commentaryError,
    status,
    error,
    reload,
    addChatMessage
  } = useLiveMatch("demo");
  const { auth, login, signup, logout } = useAuth();

  const target: OpenTarget | null = match
    ? match.nextOver ?? {
        loop: match.loop,
        innings: (match.openInnings === 2 ? 2 : 1) as 1 | 2,
        over: match.openOver ?? 1
      }
    : null;

  return (
    <main className="min-h-screen bg-slate-950 text-white">
      <div className="mx-auto flex min-h-screen w-full max-w-md flex-col gap-4 px-4 py-5 sm:max-w-2xl sm:px-6 sm:py-8">
        <header className="flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-emerald-400">
              Krikbuzz Live
            </p>
            <h1 className="text-lg font-semibold text-white">Match centre</h1>
          </div>
          <ConnectionBadge status={status} />
        </header>

        <AuthPanel auth={auth} onLogin={login} onSignup={signup} onLogout={logout} />

        {status === "loading" ? (
          <LoadingState />
        ) : !match || status === "error" ? (
          <ErrorState message={error ?? "Something went wrong."} onRetry={reload} />
        ) : (
          <>
            <Scoreboard match={match} />
            <PredictionsPanel
              matchId="demo"
              target={target}
              currentLoop={match.loop}
              token={auth?.token ?? null}
              onUnauthorized={logout}
            />
            <CommentaryFeed
              entries={commentary}
              status={commentaryStatus}
              error={commentaryError}
              onRetry={reload}
            />
            <AskPanel
              matchId="demo"
              token={auth?.token ?? null}
              onUnauthorized={logout}
            />
            <Leaderboard entries={leaderboard} />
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
            <BallFeed balls={balls} />
          </>
        )}
      </div>
    </main>
  );
}
