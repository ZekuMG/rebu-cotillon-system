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

  const schedule = () => {
    if (!disposed) timer = setTimeoutFn(tick, delayMs);
  };
  const tick = async () => {
    timer = null;
    if (disposed) return;
    try {
      if (!shouldAttempt()) {
        delayMs = 15000;
        return;
      }
      const recovered = await recover();
      delayMs = recovered ? 15000 : Math.min(delayMs * 2, 60000);
    } catch (error) {
      delayMs = Math.min(delayMs * 2, 60000);
      onError(error);
    } finally {
      schedule();
    }
  };

  schedule();
  return {
    dispose() {
      disposed = true;
      if (timer !== null) clearTimeoutFn(timer);
    },
  };
};
