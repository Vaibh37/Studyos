import { withDeadline } from "./deadline.js";

const RETRY_START_MS = 5_000;
const RETRY_MAX_MS = 120_000;
const retryableRefresh = error => ["auth/network-request-failed", "auth/timeout", "SOCKET_CREDENTIAL_TIMEOUT"].includes(error?.code);

export function createSocketSession({
  getUser, getAppCheckToken, loadSocketClient, apiUrl, logger = console,
  setInterval = globalThis.setInterval, clearInterval = globalThis.clearInterval,
  setTimeout = globalThis.setTimeout, clearTimeout = globalThis.clearTimeout,
  credentialTimeoutMs = 15_000,
}) {
  // All StudyOS pages share one socket and one token-refresh schedule.
  let socket = null;
  let socketUser = null;
  let tokenRefreshInterval = null;
  let refreshingTarget = null;
  let recoveryRequired = false;
  let retryTimer = null;
  let retryDelay = RETRY_START_MS;
  let credentialEpoch = 0;

  const clearRetry = () => {
    if (retryTimer !== null) clearTimeout(retryTimer.id);
    retryTimer = null;
  };
  const isCurrent = (target, user) => target === socket && getUser() === user && socketUser === user;
  const credentials = operation => withDeadline(operation, {
    timeoutMs: credentialTimeoutMs,
    timeoutError: () => Object.assign(new Error("Socket credential refresh timed out"), { code: "SOCKET_CREDENTIAL_TIMEOUT" }),
  });

  function scheduleRetry(target, user) {
    if (retryTimer !== null || !isCurrent(target, user)) return;
    const pending = { id: null };
    retryTimer = pending;
    pending.id = setTimeout(() => {
      if (retryTimer !== pending) return;
      retryTimer = null;
      if (isCurrent(target, user)) void refreshAndReconnect(target);
    }, retryDelay);
    retryDelay = Math.min(retryDelay * 2, RETRY_MAX_MS);
  }

  const refreshAndReconnect = async target => {
    if (target !== socket || refreshingTarget === target || retryTimer !== null) return;
    const user = getUser();
    if (!user || user !== socketUser) {
      disconnectSocket();
      return;
    }

    refreshingTarget = target;
    recoveryRequired = true;
    credentialEpoch++;
    try {
      // Firebase refresh fails if the user's refresh credentials are revoked,
      // disabled, or no longer valid. Never reuse the previous access token.
      const token = await credentials(() => user.getIdToken(true));
      if (!isCurrent(target, user)) return;
      const appCheckToken = await credentials(getAppCheckToken);
      if (!isCurrent(target, user)) return;
      target.auth = { token, appCheckToken };
      if (target.connected) target.disconnect();
      target.connect();
      recoveryRequired = false;
      retryDelay = RETRY_START_MS;
    } catch (error) {
      logger.warn("Socket session refresh failed:", error?.message || error);
      if (isCurrent(target, user)) {
        // Disable Socket.IO's own reconnect using the previous auth payload.
        // Only a successful forced credential refresh may reconnect this socket.
        target.disconnect();
        if (retryableRefresh(error)) scheduleRetry(target, user);
      }
    } finally {
      if (refreshingTarget === target) refreshingTarget = null;
    }
  };

  const connectSocket = async () => {
    const user = getUser();
    if (!user) throw new Error("User is not logged in");
    // Consumers may ask for this shared socket while recovery is pending. Keep
    // their listeners, but never reconnect it with a cached credential.
    if (socket && socketUser === user && recoveryRequired) return socket;

    const epoch = credentialEpoch;
    const [{ io }, token, appCheckToken] = await Promise.all([
      loadSocketClient(), user.getIdToken(), getAppCheckToken(),
    ]);
    if (getUser() !== user) {
      throw new Error("Login changed while connecting");
    }

    // A slow ordinary acquisition must not replace credentials from a forced
    // refresh that started and finished while it was pending, or resurrect a
    // connection explicitly cancelled while the first credentials were read.
    if (credentialEpoch !== epoch) {
      if (socket && socketUser === user) return socket;
      throw new Error("Socket connection was cancelled");
    }
    // Never reuse a previous user's socket after switching accounts.
    if (socket && socketUser !== user) disconnectSocket();
    if (socket) {
      if (recoveryRequired) return socket;
      socket.auth = { token, appCheckToken };
      if (!socket.connected) socket.connect();
      return socket;
    }

    const connectedSocket = io(apiUrl, { auth: { token, appCheckToken } });
    socket = connectedSocket;
    socketUser = user;

    connectedSocket.on("connect", () => {
      logger.log("Socket connected:", connectedSocket.id);
    });

    connectedSocket.on("connect_error", (error) => {
      logger.error("Socket connection error:", error.message);
    });

    connectedSocket.on("disconnect", (reason) => {
      logger.log("Socket disconnected:", reason);
      // Server-requested disconnects may be due to an expired Firebase token.
      // Force-refresh and let the server perform revocation checks again.
      if (reason === "io server disconnect" && socket === connectedSocket) {
        void refreshAndReconnect(connectedSocket);
      }
    });

    // Refresh ID tokens before their usual one-hour expiry; reconnecting
    // causes the server to validate current revocation and disabled state.
    tokenRefreshInterval = setInterval(() => {
      void refreshAndReconnect(connectedSocket);
    }, 40 * 60 * 1000);

    return connectedSocket;
  };

  const getSocket = () => socket;
  const disconnectObsoleteSocket = user => {
    if (socket && socketUser !== user) disconnectSocket();
  };

  const disconnectSocket = () => {
    if (tokenRefreshInterval) {
      clearInterval(tokenRefreshInterval);
      tokenRefreshInterval = null;
    }
    clearRetry();
    credentialEpoch++;
    retryDelay = RETRY_START_MS;
    recoveryRequired = false;
    refreshingTarget = null;
    socketUser = null;
    if (!socket) return;
    const previous = socket;
    socket = null;
    previous.disconnect();
    previous.removeAllListeners();
  };
  return { connectSocket, getSocket, disconnectObsoleteSocket, disconnectSocket };
}
