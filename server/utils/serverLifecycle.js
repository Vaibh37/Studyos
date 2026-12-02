// Socket.IO closes its attached HTTP server. An active keep-alive response
// can become idle only after close() begins, so reap those newly idle sockets
// too. Never call closeAllConnections() while a response is still draining.
async function closeSocketHttpServer(io, server) {
  const reapIdle = setInterval(() => server.closeIdleConnections(), 100);
  reapIdle.unref();
  try {
    await io.close();
  } finally {
    clearInterval(reapIdle);
  }
}

// One bounded shutdown sequence per process. The caller owns signal handling
// and chooses the exit code, which keeps the lifecycle independently testable.
function createServerLifecycle({
  closeTransport, closeDatabases, flushMetrics, logError,
  deadlineMs = 15_000,
}) {
  let draining = false;
  let shutdownPromise;
  const timers = new Set();
  const pending = new Set();

  function schedule(task, delayMs, repeat = false) {
    if (draining) return;
    let running = false;
    const run = () => {
      if (!repeat) timers.delete(timer);
      if (draining || running) return;
      running = true;
      const work = Promise.resolve().then(() => {
        if (!draining) return task();
      }).catch(error => logError("Background job failed:", error)).finally(() => {
        pending.delete(work);
        running = false;
      });
      pending.add(work);
    };
    const timer = repeat ? setInterval(run, delayMs) : setTimeout(run, delayMs);
    timers.add(timer);
    timer.unref();
  }

  function rejectNewRequests(req, res, next) {
    if (!draining) return next();
    res.set("Connection", "close");
    res.set("Retry-After", "5");
    return res.status(503).json({ status: "unavailable", message: "StudyOS is restarting. Please try again shortly." });
  }

  function shutdown(startup = Promise.resolve()) {
    if (shutdownPromise) return shutdownPromise;
    draining = true;
    for (const timer of timers) clearTimeout(timer);
    timers.clear();

    let deadline;
    const timeout = new Promise(resolve => {
      // Keep this timer referenced, even if all other handles disappear.
      deadline = setTimeout(() => {
        logError("Server shutdown deadline exceeded:", new Error());
        resolve(false);
      }, deadlineMs);
    });

    const cleanup = (async () => {
      try {
        // In particular, do not close Mongo while the initial connection or
        // index migration is still running. Startup checks the draining flag
        // before listening or scheduling additional work.
        await startup;
        // Socket.IO closes its attached HTTP server as well. Allow existing
        // HTTP responses and already-running scheduled jobs to finish first.
        await Promise.all([closeTransport(), ...pending]);
        await closeDatabases();
        flushMetrics();
        return true;
      } catch (error) {
        logError("Server shutdown failed:", error);
        return false;
      }
    })();

    shutdownPromise = Promise.race([cleanup, timeout]).finally(() => clearTimeout(deadline));
    return shutdownPromise;
  }

  return { get draining() { return draining; }, schedule, rejectNewRequests, shutdown };
}

module.exports = { createServerLifecycle, closeSocketHttpServer };
