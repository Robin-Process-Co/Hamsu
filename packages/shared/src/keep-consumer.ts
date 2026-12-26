/**
 * Keeps one event consumer connected.
 *
 * At most one connection attempt runs at a time, however long it takes; a consumer that is
 * gone is started again after `retryMs`; the notice that a consumer closed clears only that
 * consumer's own handle, never a newer one. The returned stop waits for an attempt in
 * progress and closes what it produced, so a shutdown leaves no connection behind.
 *
 * `start` opens the consumer and resolves to its close function; it must call `onClosed`
 * when its connection or channel is gone. It is given a signal that is aborted by stop, so a
 * start in progress can give up at once instead of being waited for; `start` must be bounded
 * in time by itself (see `startEventConsumer`). Stop may be called more than once: every call
 * waits for the same single shutdown.
 */
export function keepConsumer(
  start: (onClosed: () => void, signal: AbortSignal) => Promise<() => Promise<void>>,
  onError: (err: Error) => void,
  retryMs = 5000,
): () => Promise<void> {
  let stopped = false;
  let current: { close: () => Promise<void> } | null = null;
  let attempt: Promise<void> | null = null;
  let stopping: Promise<void> | null = null;
  const cancel = new AbortController();
  const connect = (): Promise<void> => {
    if (stopped || current || attempt) return attempt ?? Promise.resolve();
    // Begun on a later turn, so that `attempt` is assigned before anything can finish: a start
    // that throws at once is then reported and retried like any other failure.
    const mine: Promise<void> = Promise.resolve().then(async () => {
      let gone = false;
      const own: { close: () => Promise<void> } = { close: async () => undefined };
      try {
        own.close = await start(() => {
          gone = true;
          if (current === own) current = null;
        }, cancel.signal);
        // Stopped or already gone while it was starting: it is closed, not kept.
        if (stopped || gone) await own.close().catch(() => undefined);
        else current = own;
      } catch (err) {
        onError(err as Error);
      } finally {
        if (attempt === mine) attempt = null;
      }
    });
    attempt = mine;
    return attempt;
  };
  void connect();
  const timer = setInterval(() => void connect(), retryMs);
  return () =>
    (stopping ??= (async () => {
      stopped = true;
      clearInterval(timer);
      cancel.abort();
      await attempt;
      const last = current;
      current = null;
      await last?.close().catch(() => undefined);
    })());
}
