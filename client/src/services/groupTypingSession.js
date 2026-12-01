// Transient typing events must never outlive the input that triggered them.
// Own exactly one idle timer and one socket acquisition per mounted session.
export function createGroupTypingSession({
  connect, onUpdate = () => {}, onDisconnect = () => {}, onError = () => {},
  setTimer = setTimeout, clearTimer = clearTimeout, idleMs = 2200,
}) {
  let socket, flight, timer, group = "", announced = "", disposed = false;

  function announce() {
    if (disposed || !group || announced === group || !socket?.connected) return;
    announced = group;
    socket.emit("group:typing:start", { groupId: group });
  }
  function disconnected() {
    announced = "";
    onDisconnect();
  }
  function connectOnce() {
    if (disposed || socket || flight) return;
    flight = Promise.resolve().then(() => disposed ? null : connect()).then(target => {
      if (!target || disposed) return;
      socket = target;
      socket.on("connect", announce);
      socket.on("disconnect", disconnected);
      socket.on("group:typing:update", onUpdate);
      announce();
    }).catch(error => {
      if (!disposed) onError(error);
    }).finally(() => { flight = null; });
  }
  function stop(expectedGroup) {
    if (!group || (expectedGroup && String(expectedGroup) !== group)) return;
    if (timer !== undefined) clearTimer(timer);
    timer = undefined;
    group = "";
    const previous = announced;
    announced = "";
    // Never queue a transient stop on a disconnected or new-account socket.
    if (previous && socket?.connected) socket.emit("group:typing:stop", { groupId: previous });
  }
  function start(groupId) {
    if (disposed || !groupId) return;
    const next = String(groupId);
    if (group !== next) { stop(); group = next; }
    if (timer !== undefined) clearTimer(timer);
    const current = setTimer(() => {
      if (timer === current) stop(next);
    }, idleMs);
    timer = current;
    // Set the timer before any asynchronous connection work. Later
    // keystrokes extend the same burst instead of creating orphan timers.
    connectOnce();
    announce();
  }
  function select(groupId) {
    if (group && group !== String(groupId || "")) stop();
  }
  function dispose() {
    if (disposed) return;
    stop();
    disposed = true;
    if (!socket) return;
    socket.off("connect", announce);
    socket.off("disconnect", disconnected);
    socket.off("group:typing:update", onUpdate);
    socket = undefined;
  }
  return { connect: connectOnce, start, stop, select, dispose };
}
