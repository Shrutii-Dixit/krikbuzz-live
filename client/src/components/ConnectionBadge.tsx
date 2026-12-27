import type { ConnectionStatus } from "../hooks/useLiveMatch";

const STYLES: Record<ConnectionStatus, { label: string; className: string; dot: string }> = {
  loading: {
    label: "Loading",
    className: "border-stadium-700 bg-stadium-800/80 text-slate-300",
    dot: "bg-slate-400"
  },
  connecting: {
    label: "Connecting",
    className: "border-amber-500/40 bg-amber-500/10 text-amber-200",
    dot: "bg-amber-400 animate-pulse"
  },
  live: {
    label: "Live",
    className: "border-volt/50 bg-volt/10 text-volt",
    dot: "bg-volt animate-pulse"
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
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-1 text-[10px] font-bold uppercase tracking-wide ${style.className}`}
    >
      <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${style.dot}`} />
      {style.label}
    </span>
  );
}
