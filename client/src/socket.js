import { auth } from "./firebase";
import { API_URL } from "./services/api";
import { getAppCheckToken } from "./services/appCheck";

// Keep the realtime lifecycle and Socket.IO off the initial workspace route.
// Synchronous disconnect/inspection calls still operate on the shared session.
let session;
let generation = 0;
export async function connectSocket() {
  const user = auth.currentUser;
  if (!user) throw new Error("User is not logged in");
  const current = generation;
  if (!session) {
    const { createSocketSession } = await import("./services/socketSession");
    if (auth.currentUser !== user || generation !== current) throw new Error("Login changed while connecting");
    session ||= createSocketSession({
      getUser: () => auth.currentUser,
      getAppCheckToken,
      loadSocketClient: () => import("socket.io-client"),
      apiUrl: API_URL,
    });
  }
  return session.connectSocket();
}
export const getSocket = () => session?.getSocket() || null;
export const disconnectObsoleteSocket = user => session?.disconnectObsoleteSocket(user);
export const disconnectSocket = () => {
  generation++;
  session?.disconnectSocket();
};
