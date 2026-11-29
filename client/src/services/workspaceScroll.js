// Web pages retain document scrolling. On Android, the fixed workspace owns
// its own content viewport so the app chrome never moves with a page.
export function scrollWorkspaceToTop(behavior = "auto") {
  const native = document.documentElement.dataset.nativeWorkspace === "active";
  const scroller = native && document.getElementById("workspace-main");
  if (scroller) scroller.scrollTo({ top: 0, left: 0, behavior: "instant" });
  else window.scrollTo({ top: 0, left: 0, behavior });
}
