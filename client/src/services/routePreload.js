import { loadModuleWithDeadline } from "./deadline.js";
const loaders = {
  dashboard: () => import("../pages/Dashboard"),
  tasks: () => import("../pages/Tasks"),
  subjects: () => import("../pages/Subjects"),
  notes: () => import("../pages/Notes"),
  flashcards: () => import("../pages/Flashcards"),
  calendar: () => import("../pages/Calendar"),
  focus: () => import("../pages/StudyRooms"),
  progress: () => import("../pages/Progress"),
  leaderboard: () => import("../pages/Leaderboard"),
  "study-rooms": () => import("../pages/StudyRooms"),
  groups: () => import("../pages/Groups"),
  chats: () => import("../pages/Chats"),
  settings: () => import("../pages/Settings"),
};
export function getStartupPage() {
  let saved;
  try { saved = localStorage.getItem("studyos_startup_page"); } catch { /* Storage disabled. */ }
  return Object.hasOwn(loaders, saved) ? saved : "dashboard";
}
// Explicit workspace URLs need their destination even on slower networks.
// Do not preload unknown paths, private admin screens or public pages.
export function requestedWorkspacePage(pathname) {
  const match = /^\/app(?:\/([^/]+))?\/?$/.exec(pathname);
  if (!match) return null;
  const page = match[1] || getStartupPage();
  return Object.hasOwn(loaders, page) ? page : null;
}
const flights = new Map();
export function loadWorkspacePage(page) {
  if (!Object.hasOwn(loaders, page)) return Promise.reject(new Error("Unknown workspace route"));
  if (page === "focus") page = "study-rooms";
  if (!flights.has(page)) {
    flights.set(page, loadModuleWithDeadline(loaders[page]).catch(error => {
      flights.delete(page);
      throw error;
    }));
  }
  return flights.get(page);
}
export function canSpeculate() {
  if (typeof navigator === "undefined" || navigator.onLine === false) return false;
  const connection = navigator.connection;
  return !connection?.saveData && !["slow-2g", "2g", "3g"].includes(connection?.effectiveType);
}
export function preloadWorkspacePath(path) {
  if (!canSpeculate()) return;
  const page = path.split("/")[2];
  if (Object.hasOwn(loaders, page)) void loadWorkspacePage(page).catch(() => {});
}
// On phones, save bandwidth/CPU for the requested page. Hover/focus/tap
// intent still preloads the actual destination through preloadWorkspacePath.
export function scheduleWorkspaceWarmup(pathname) {
  if (!canSpeculate() || window.matchMedia("(pointer: coarse)").matches ||
      (navigator.deviceMemory && navigator.deviceMemory <= 4) ||
      (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4)) return () => {};
  // Warm at most one lightweight destination. Focus includes the room
  // controller and should only load on navigation intent or restored presence.
  const candidate = ["/app/dashboard", "/app/tasks"].find(path =>
    path !== pathname && !flights.has(path.split("/")[2]));
  if (!candidate) return () => {};
  const run = () => {
    if (document.visibilityState === "visible" && canSpeculate()) preloadWorkspacePath(candidate);
  };
  let idle = null;
  const timer = setTimeout(() => {
    if ("requestIdleCallback" in window) idle = window.requestIdleCallback(run);
  }, 2500);
  return () => { clearTimeout(timer); if (idle !== null) window.cancelIdleCallback(idle); };
}
