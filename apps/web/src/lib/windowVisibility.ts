// Desktop keeps this page unthrottled while a thread pop-out is open, and an unthrottled
// page reads as visible even when its window is minimized or hidden.
let desktopWindowHidden = false;
const desktopWindowHiddenListeners = new Set<() => void>();
if (typeof window !== "undefined") {
  const onHiddenChange = window.desktopBridge?.onWindowHiddenStateChange;
  if (typeof onHiddenChange === "function") {
    onHiddenChange((hidden) => {
      desktopWindowHidden = hidden;
      for (const listener of desktopWindowHiddenListeners) listener();
    });
  }
}

/** Whether anything `view` draws can be on screen, focused or not. */
export function isWindowVisible(view: Window): boolean {
  return (
    view.document.visibilityState === "visible" &&
    !(desktopWindowHidden && typeof window !== "undefined" && view === window)
  );
}

export function subscribeWindowVisibility(view: Window, listener: () => void): () => void {
  view.document.addEventListener("visibilitychange", listener);
  desktopWindowHiddenListeners.add(listener);
  return () => {
    view.document.removeEventListener("visibilitychange", listener);
    desktopWindowHiddenListeners.delete(listener);
  };
}
