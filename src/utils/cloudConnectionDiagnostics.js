const MAX_MESSAGE_LENGTH = 300;

// One tracker per attempt. Freeze unfinished timings on abort, even when a
// request never settles or eventually delivers a response after the timeout.
export const createCloudSourceTracker = ({ signal, now = () => performance.now() } = {}) => {
  const timings = [];
  const finish = (timing, status) => {
    if (timing.status !== 'pending') return;
    timing.status = status;
    timing.endedAt = now();
  };

  signal?.addEventListener('abort', () => {
    timings.forEach((timing) => finish(timing, 'aborted'));
  }, { once: true });

  const track = async (source, query) => {
    signal?.throwIfAborted();
    const timing = { source, startedAt: now(), status: 'pending' };
    timings.push(timing);
    try {
      const result = await query();
      finish(timing, result?.error ? 'error' : 'ok');
      return result;
    } catch (error) {
      finish(timing, error?.name === 'AbortError' ? 'aborted' : 'error');
      throw error;
    }
  };

  const snapshot = () => {
    const at = now();
    return timings.map(({ source, status, startedAt, endedAt }) => ({
      source,
      status,
      elapsedMs: Math.max(0, Math.round((endedAt ?? at) - startedAt)),
    }));
  };

  return { track, snapshot };
};

const describeFailure = (source, result, optionalSources) => {
  const error = result?.status === 'rejected' ? result.reason : result?.value?.error;
  if (result?.status === 'fulfilled' && !error) return null;

  return {
    source,
    critical: !optionalSources.includes(source),
    code: error?.code || null,
    status: error?.status || null,
    message: String(error?.message || error || 'Error desconocido').slice(0, MAX_MESSAGE_LENGTH),
  };
};

export const describeCloudSourceFailures = (namedResults, optionalSources = []) =>
  namedResults
    .map(([source, result]) => describeFailure(source, result, optionalSources))
    .filter(Boolean);

export const formatCloudConnectionReport = ({ entries = [], appVersion, online, now = new Date() }) =>
  JSON.stringify({
    appVersion,
    generatedAt: now.toISOString(),
    browserOnline: online,
    incidents: entries
      .filter((entry) => String(entry?.scope || '').startsWith('cloud:'))
      .slice(-10)
      .map((entry) => ({
        at: entry.at,
        scope: entry.scope,
        code: entry.code || null,
        status: entry.status || null,
        message: entry.message || null,
        browserOnline: entry.browserOnline ?? null,
        elapsedMs: entry.elapsedMs ?? null,
        attempt: Number.isInteger(entry.attempt) ? entry.attempt : undefined,
        timeoutMs: Number.isFinite(entry.timeoutMs) ? entry.timeoutMs : undefined,
        productSyncMode: ['full', 'incremental'].includes(entry.productSyncMode) ? entry.productSyncMode : undefined,
        sourceTimings: Array.isArray(entry.sourceTimings)
          ? entry.sourceTimings
              .filter((item) => typeof item?.source === 'string' && typeof item.status === 'string' && Number.isFinite(item.elapsedMs))
              .map(({ source, status, elapsedMs }) => ({ source, status, elapsedMs }))
          : undefined,
        channelStatus: entry.channelStatus || null,
        heartbeatStatus: entry.heartbeatStatus || null,
        failures: entry.failures || null,
      })),
  }, null, 2);
