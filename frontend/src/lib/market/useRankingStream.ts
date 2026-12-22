import { useEffect, useRef, useState } from "react";
import { marketApi, rankingStreamUrl } from "./api";
import { serverOffsetMs } from "./time";
import type { RankingSnapshot } from "./types";

export type RankingStreamState = {
  snapshot: RankingSnapshot | null;
  /** True while the live stream is connected; false means the table may be behind. */
  live: boolean;
  /** Add to `Date.now()` to estimate server time. Null until the first server reading. */
  offsetMs: number | null;
  failed: boolean;
};

const POLL_MS = 5000;

/**
 * Live ranking for one competition (D-074).
 *
 * The server sends a full snapshot on every connect and after every committed change, so a
 * reconnect needs no replay. An older snapshot never replaces a newer one. If the stream
 * cannot be opened the hook falls back to polling the same snapshot endpoint, and `live`
 * stays false so the page can say the table may be delayed.
 */
export function useRankingStream(opportunityId: string | null, enabled: boolean): RankingStreamState {
  const [state, setState] = useState<RankingStreamState>({ snapshot: null, live: false, offsetMs: null, failed: false });
  const latest = useRef<bigint>(BigInt(-1));

  useEffect(() => {
    if (!opportunityId || !enabled) return;
    let closed = false;
    let source: EventSource | null = null;
    let poll: number | null = null;
    latest.current = BigInt(-1);

    const accept = (snapshot: RankingSnapshot, live: boolean) => {
      if (closed) return;
      const offsetMs = serverOffsetMs(snapshot.serverTime, Date.now());
      let version: bigint;
      try {
        version = BigInt(snapshot.version);
      } catch {
        return;
      }
      if (version < latest.current) {
        setState((prev) => ({ ...prev, live, offsetMs, failed: false }));
        return;
      }
      latest.current = version;
      setState({ snapshot, live, offsetMs, failed: false });
    };

    const pollOnce = async () => {
      try {
        accept(await marketApi.getRanking(opportunityId), false);
      } catch {
        if (!closed) setState((prev) => ({ ...prev, live: false, failed: prev.snapshot === null }));
      }
    };
    const startPolling = () => {
      if (poll !== null || closed) return;
      void pollOnce();
      poll = window.setInterval(() => void pollOnce(), POLL_MS);
    };
    const stopPolling = () => {
      if (poll !== null) window.clearInterval(poll);
      poll = null;
    };

    if (typeof EventSource === "undefined") {
      startPolling();
    } else {
      source = new EventSource(rankingStreamUrl(opportunityId), { withCredentials: true });
      source.addEventListener("snapshot", (event) => {
        stopPolling();
        try {
          accept(JSON.parse((event as MessageEvent<string>).data) as RankingSnapshot, true);
        } catch {
          // A malformed frame is ignored; the next snapshot replaces it.
        }
      });
      source.addEventListener("ping", (event) => {
        try {
          const { serverTime } = JSON.parse((event as MessageEvent<string>).data) as { serverTime: string };
          const offsetMs = serverOffsetMs(serverTime, Date.now());
          if (!closed) setState((prev) => ({ ...prev, offsetMs, live: true }));
        } catch {
          // ignored
        }
      });
      source.onerror = () => {
        // EventSource reconnects by itself; poll meanwhile so the table does not freeze silently.
        if (!closed) setState((prev) => ({ ...prev, live: false }));
        startPolling();
      };
    }

    return () => {
      closed = true;
      source?.close();
      stopPolling();
    };
  }, [opportunityId, enabled]);

  return state;
}
