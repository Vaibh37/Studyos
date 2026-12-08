const { logError } = require("./safeLogger");
const firebaseAdminAuth = require("../config/firebaseAdmin");

// A socket keeps receiving group broadcasts without making more HTTP requests.
// Firebase token revocation must therefore be rechecked for live sockets too.
// Recheck once per Firebase UID, then evaluate each socket's own sign-in time.
// Existing per-connection JWT expiry is also enforced.
const SOCKET_SESSION_CHECK_MS = 2 * 60 * 1000;

function isSessionInvalid(session, userRecord, nowSeconds) {
  if (!session || !Number.isFinite(session.authTime) ||
      !Number.isFinite(session.expiresAt)) return true;
  if (nowSeconds >= session.expiresAt) return true;
  if (!userRecord || userRecord.disabled === true) return true;
  const revokedAfter = new Date(userRecord.tokensValidAfterTime || 0).getTime() / 1000;
  if (!Number.isFinite(revokedAfter)) return true;
  return session.authTime < revokedAfter;
}

async function disconnectInvalidFirebaseSockets(
  io,
  { auth = firebaseAdminAuth, now = Date.now(), logger = console } = {}
) {
  const sockets = [...io.sockets.sockets.values()]
    .filter(socket => socket.user?.uid);
  const byUid = new Map();
  for (const socket of sockets) {
    const uid = socket.user.uid;
    if (!byUid.has(uid)) byUid.set(uid, []);
    byUid.get(uid).push(socket);
  }

  let disconnected = 0;
  const nowSeconds = now / 1000;
  // Evaluate each UID as soon as its lookup settles. An unrelated slow
  // provider request must not delay already-known account revocations.
  await Promise.all([...byUid].map(async ([uid, userSockets]) => {
    let account;
    try {
      account = await auth.getUser(uid);
    } catch (error) {
      if (error?.code === "auth/user-not-found") {
        account = null;
      } else {
        // Transient provider failures should not sign everyone out.
        // Token expiry is still checked below; retry account state next pass.
        logError("Firebase socket revocation recheck unavailable:", error, logger.error.bind(logger));
      }
    }
    for (const socket of userSockets) {
      if (!socket.connected || socket.user.uid !== uid) continue;
      const session = socket.data.firebaseSession;

      // During an authentication-provider outage, don't assume the user was
      // revoked, but never permit an expired/malformed token to stay active.
      const unavailable = account === undefined;
      const expired = !session ||
        !Number.isFinite(session.expiresAt) || nowSeconds >= session.expiresAt ||
        !Number.isFinite(session.authTime);
      if ((unavailable && expired) ||
          (!unavailable && isSessionInvalid(session, account, nowSeconds))) {
        socket.disconnect(true);
        disconnected++;
      }
    }
  }));
  return { checkedSockets: sockets.length, checkedUsers: byUid.size, disconnected };
}

// Token expiry must not depend on the provider responding to the periodic
// revocation check. Schedule an independent disconnect for every verified
// socket, including passive recipients of private group broadcasts.
function enforceSocketExpiry(socket, { clock = Date.now, schedule = setTimeout, cancel = clearTimeout } = {}) {
  const expiry = socket.data.firebaseSession?.expiresAt;
  const delay = Number.isFinite(expiry) ? expiry * 1000 - clock() : 0;
  if (delay <= 0) { socket.disconnect(true); return false; }
  const timer = schedule(() => socket.disconnect(true), Math.min(delay, 2_147_483_647));
  timer?.unref?.();
  socket.once("disconnect", () => cancel(timer));
  return true;
}

module.exports = {
  enforceSocketExpiry,
  SOCKET_SESSION_CHECK_MS,
  isSessionInvalid,
  disconnectInvalidFirebaseSockets,
};
