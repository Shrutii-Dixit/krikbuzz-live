import { useCallback, useEffect, useState } from "react";
import { applyBallToMatch } from "../lib/liveScore";
import type { Ball, BallMessage, MatchState } from "../lib/types";

export type ConnectionStatus = "loading" | "connecting" | "live" | "reconnecting" | "error";

export interface LiveMatchState {
  match: MatchState | null;
  balls: Ball[];
  status: ConnectionStatus;
  error: string | null;
  reload: () => void;
}

const MAX_BALLS = 60;
const MAX_BACKOFF_MS = 15_000;

export function useLiveMatch(matchId: string): LiveMatchState {
  const [match, setMatch] = useState<MatchState | null>(null);
  const [balls, setBalls] = useState<Ball[]>([]);
  const [status, setStatus] = useState<ConnectionStatus>("loading");
  const [error, setError] = useState<string | null>(null);
  const [loadToken, setLoadToken] = useState(0);

  const reload = useCallback(() => setLoadToken((value) => value + 1), []);

  useEffect(() => {
    let cancelled = false;
    let socket: WebSocket | null = null;
    let retryTimer: number | null = null;
    let attempt = 0;
    let connectedOnce = false;
    let lastSeq = 0;

    setMatch(null);
    setBalls([]);
    setError(null);
    setStatus("loading");

    const clearRetry = (): void => {
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
    };

    const scheduleReconnect = (): void => {
      if (cancelled) {
        return;
      }
      setStatus("reconnecting");
      const delay = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(attempt, 4));
      attempt += 1;
      clearRetry();
      retryTimer = window.setTimeout(() => {
        retryTimer = null;
        connect();
      }, delay);
    };

    const connect = (): void => {
      if (cancelled) {
        return;
      }
      setStatus(attempt === 0 && !connectedOnce ? "connecting" : "reconnecting");
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const url = `${protocol}//${window.location.host}/ws?matchId=${encodeURIComponent(
        matchId
      )}&since=${lastSeq}`;

      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch {
        scheduleReconnect();
        return;
      }
      socket = ws;

      ws.onopen = () => {
        if (cancelled || socket !== ws) {
          return;
        }
        attempt = 0;
        connectedOnce = true;
        setStatus("live");
      };

      ws.onmessage = (event) => {
        if (cancelled || socket !== ws) {
          return;
        }

        let message: Partial<BallMessage>;
        try {
          message = JSON.parse(String(event.data)) as Partial<BallMessage>;
        } catch {
          return;
        }
        if (message.type !== "ball" || typeof message.seq !== "number") {
          return;
        }

        const ball = message as BallMessage;
        if (ball.seq <= lastSeq) {
          return;
        }

        // seq is global (BIGSERIAL), so another match can create gaps in this match's seqs.
        lastSeq = ball.seq;
        setBalls((previous) => [ball, ...previous].slice(0, MAX_BALLS));
        setMatch((previous) => (previous ? applyBallToMatch(previous, ball) : previous));
      };

      ws.onclose = () => {
        if (cancelled || socket !== ws) {
          return;
        }
        socket = null;
        scheduleReconnect();
      };
    };

    async function load(): Promise<void> {
      try {
        const response = await fetch(`/api/matches/${encodeURIComponent(matchId)}`);
        if (!response.ok) {
          throw new Error(response.status === 404 ? "Match not found" : "Could not load match");
        }
        const data = (await response.json()) as MatchState;
        if (cancelled) {
          return;
        }

        const recent = [...(data.recentBalls ?? [])].sort((a, b) => a.seq - b.seq);
        lastSeq = data.latestSeq ?? (recent.length > 0 ? recent[recent.length - 1].seq : 0);
        setMatch(data);
        setBalls([...recent].reverse().slice(0, MAX_BALLS));
        connect();
      } catch (caught) {
        if (cancelled) {
          return;
        }
        setError(caught instanceof Error ? caught.message : "Could not load match");
        setStatus("error");
      }
    }

    void load();

    return () => {
      cancelled = true;
      clearRetry();
      if (socket) {
        const ws = socket;
        socket = null;
        ws.onopen = null;
        ws.onmessage = null;
        ws.onclose = null;
        ws.onerror = null;
        ws.close();
      }
    };
  }, [matchId, loadToken]);

  return { match, balls, status, error, reload };
}
