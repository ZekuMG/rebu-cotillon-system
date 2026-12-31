// REST can fail while the browser and Realtime stay online. Keep recovery
// independent of network/socket events, and never overlap its own attempts.
export const createCloudRecoveryLoop = ({
  shouldAttempt,
  recover,
  onError = () => {},
  setTimeoutFn = globalThis.setTimeout.bind(globalThis),
  clearTimeoutFn = globalThis.clearTimeout.bind(globalThis),
}) => {
  let disposed = false;
  let timer = null;
  let delayMs = 15000;
  let running = false;
  let waitingToRetry = false;
  let failures = 0;

  const schedule = () => {
    if (!disposed) timer = setTimeoutFn(tick, delayMs);
  };
  const tick = async () => {
    timer = null;
    if (disposed || running) return;
    running = true;
    waitingToRetry = false;
    try {
      if (!shouldAttempt()) {
        failures = 0;
        delayMs = 15000;
        return;
      }
      const recovered = await recover(failures + 1);
      failures = recovered ? 0 : failures + 1;
    } catch (error) {
      failures++;
      onError(error);
    } finally {
      running = false;
      waitingToRetry = failures > 0;
      delayMs = Math.min(15000 * (2 ** Math.min(failures, 2)), 60000);
      schedule();
    }
  };

  schedule();
  return {
    // A fresh network event can wake an idle timer. Socket and visibility
    // events must not bypass an in-flight read or its backoff.
    request({ networkRestored = false } = {}) {
      if (disposed || running || (waitingToRetry && !networkRestored)) return;
      if (timer !== null) clearTimeoutFn(timer);
      if (networkRestored) failures = 0;
      return tick();
    },
    dispose() {
      disposed = true;
      if (timer !== null) clearTimeoutFn(timer);
    },
  };
};
