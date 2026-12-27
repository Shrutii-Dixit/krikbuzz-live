import type { ConnectionStatus } from "../hooks/useLiveMatch";

const STYLES: Record<ConnectionStatus, { label: string; className: string; dot: string }> = {
  loading: {
    label: "Loading",
    className: "border-slate-700 bg-slate-800/80 text-slate-300",
    dot: "bg-slate-400"
  },
  connecting: {
    label: "Connecting",
    className: "border-amber-500/40 bg-amber-500/10 text-amber-200",
    dot: "bg-amber-400 animate-pulse"
  },
  live: {
    label: "Live",
    className: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
    dot: "bg-emerald-400"
  },
  reconnecting: {
    label: "Reconnecting",
    className: "border-orange-500/40 bg-orange-500/10 text-orange-200",
    dot: "bg-orange-400 animate-pulse"
  },
  error: {
    label: "Offline",
    className: "border-red-500/40 bg-red-500/10 text-red-300",
    dot: "bg-red-400"
  }
};

export function ConnectionBadge({ status }: { status: ConnectionStatus }) {
  const style = STYLES[status];
  return (
    <span
      role="status"
      aria-live="polite"
      className={`inline-flex shrink-0 items-center gap-2 rounded-full border px-2.5 py-1 text-xs font-semibold ${style.className}`}
    >
      <span aria-hidden="true" className={`h-2 w-2 rounded-full ${style.dot}`} />
      {style.label}
    </span>
  );
}
