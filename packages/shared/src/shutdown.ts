/**
 * The one owner of a service's stop.
 *
 * `stop` runs once, on the first SIGTERM or SIGINT, and the process ends only when it has finished:
 * with code 0, or 1 when it failed. A signal that arrives while it runs is ignored, so nothing cuts
 * a stop in progress except the kill that follows the grace period of the runtime.
 *
 * A service that uses this must not also call Nest's `enableShutdownHooks()`: Nest then closes the
 * application on the same signal and sends the signal to the process again, which ends it by the
 * default action as soon as a one-time handler has been used up, before the stop has finished.
 * `stop` closes the application itself.
 */
export function stopOnSignals(stop: () => Promise<void>, onError: (err: Error) => void = () => undefined): void {
  let stopping = false;
  const run = () => {
    if (stopping) return;
    stopping = true;
    void stop().then(
      () => process.exit(0),
      (err) => {
        onError(err as Error);
        process.exit(1);
      },
    );
  };
  process.on("SIGTERM", run);
  process.on("SIGINT", run);
}
