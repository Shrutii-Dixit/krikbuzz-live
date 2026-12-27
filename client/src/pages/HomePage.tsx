import { BallFeed } from "../components/BallFeed";
import { ConnectionBadge } from "../components/ConnectionBadge";
import { Scoreboard } from "../components/Scoreboard";
import { useLiveMatch } from "../hooks/useLiveMatch";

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
  const { match, balls, status, error, reload } = useLiveMatch("demo");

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

        {status === "loading" ? (
          <LoadingState />
        ) : !match || status === "error" ? (
          <ErrorState message={error ?? "Something went wrong."} onRetry={reload} />
        ) : (
          <>
            <Scoreboard match={match} />
            <BallFeed balls={balls} />
          </>
        )}
      </div>
    </main>
  );
}
