import { isWindowVisible, subscribeWindowVisibility } from "./windowVisibility";

/** Every looping indicator moves on this one timer, so together they cost ~8 frames a second. */
export const VISIBLE_ANIMATION_FRAME_MS = 125;

interface ObservedAnimation {
  readonly element: HTMLElement | SVGElement;
  readonly view: Window;
  intersecting: boolean;
  running: boolean;
}

interface ObservedWindow {
  count: number;
  readonly unsubscribe: () => void;
}

const animations = new Map<Element, ObservedAnimation>();
const windows = new Map<Window, ObservedWindow>();
let observer: IntersectionObserver | null = null;
let reducedMotion: MediaQueryList | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let frame = 0;

// The keyframes stay in CSS, paused: Chromium composites a running CSS animation on every vsync,
// even a stepped one, while a paused one redraws only when its delay moves.
function writeFrame({ element }: ObservedAnimation) {
  element.style.setProperty(
    "--visible-animation-delay",
    `${(-frame * VISIBLE_ANIMATION_FRAME_MS) / 1000}s`,
  );
}

function tick() {
  frame += 1;
  for (const animation of animations.values()) {
    if (animation.running) writeFrame(animation);
  }
}

function syncTimer() {
  const needed = [...animations.values()].some((animation) => animation.running);
  if (needed && timer === null) {
    timer = setInterval(tick, VISIBLE_ANIMATION_FRAME_MS);
  } else if (!needed && timer !== null) {
    clearInterval(timer);
    timer = null;
  }
}

function updateAnimation(animation: ObservedAnimation) {
  const running =
    animation.intersecting && isWindowVisible(animation.view) && !reducedMotion?.matches;
  if (running === animation.running) return;
  animation.running = running;
  if (running) writeFrame(animation);
  animation.element.style.setProperty(
    "--visible-animation-will-change",
    running ? "transform" : "auto",
  );
}

function updateAnimations() {
  for (const animation of animations.values()) updateAnimation(animation);
  syncTimer();
}

function retainWindow(view: Window) {
  const observed = windows.get(view);
  if (observed) observed.count += 1;
  else
    windows.set(view, { count: 1, unsubscribe: subscribeWindowVisibility(view, updateAnimations) });
}

function releaseWindow(view: Window) {
  const observed = windows.get(view);
  if (!observed) return;
  observed.count -= 1;
  if (observed.count > 0) return;
  windows.delete(view);
  observed.unsubscribe();
}

/**
 * Ref callback that steps the `visible-animate-*` and shimmer classes on the element and inside
 * it while it is on screen. All of them share one clock, so equal animations stay in phase.
 */
export function observeVisibleAnimation(element: HTMLElement | SVGElement | null) {
  if (element === null) return;
  if (typeof IntersectionObserver === "undefined") return;

  if (observer === null) {
    reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    reducedMotion.addEventListener("change", updateAnimations);
    observer = new IntersectionObserver((entries, source) => {
      if (source !== observer) return;
      for (const entry of entries) {
        const animation = animations.get(entry.target);
        if (!animation) continue;
        animation.intersecting = entry.isIntersecting;
        updateAnimation(animation);
      }
      syncTimer();
    });
  }

  const view = element.ownerDocument.defaultView ?? window;
  retainWindow(view);
  const previous = animations.get(element);
  if (previous) releaseWindow(previous.view);
  const animation: ObservedAnimation = { element, view, intersecting: false, running: false };
  animations.set(element, animation);
  writeFrame(animation);
  observer.observe(element);

  return () => {
    if (animations.get(element) !== animation) return;
    animations.delete(element);
    releaseWindow(view);
    observer?.unobserve(element);
    element.style.removeProperty("--visible-animation-delay");
    element.style.removeProperty("--visible-animation-will-change");
    syncTimer();
    if (animations.size === 0) {
      observer?.disconnect();
      observer = null;
      reducedMotion?.removeEventListener("change", updateAnimations);
      reducedMotion = null;
    }
  };
}
