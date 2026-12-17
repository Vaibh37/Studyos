// A toggle is not idempotent. Do not queue it while offline or automatically
// replay it after a lost acknowledgement: the server may already have applied it.
export async function requestGroupReaction(socket, payload) {
  if (!socket?.connected) return { ok: false, message: "Not connected. Try again when chat reconnects." };
  try {
    const response = await socket.timeout(8000).emitWithAck("group:message:reaction-toggle", payload);
    return response || { ok: false, message: "No response from server" };
  } catch {
    return { ok: false, message: "Reaction was not confirmed. Check the chat before trying again." };
  }
}
