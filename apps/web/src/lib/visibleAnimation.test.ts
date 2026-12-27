import { describe, expect, it, vi } from "vite-plus/test";

import { observeVisibleAnimation, VISIBLE_ANIMATION_FRAME_MS } from "./visibleAnimation";

function setup() {
  const observers: Array<(target: Element, isIntersecting: boolean) => void> = [];
  const document = Object.assign(new EventTarget(), {
    visibilityState: "visible" as DocumentVisibilityState,
  });
  const reducedMotion = Object.assign(new EventTarget(), { matches: false });
  const view = { document, matchMedia: () => reducedMotion };
  vi.stubGlobal("window", view);
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: (entries: IntersectionObserverEntry[], source: unknown) => void) {
        observers.push((target, isIntersecting) =>
          callback([{ target, isIntersecting } as IntersectionObserverEntry], this),
        );
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.useFakeTimers();

  const indicator = () => {
    const properties = new Map<string, string>();
    const writes = vi.fn((name: string, value: string) => void properties.set(name, value));
    const element = {
      ownerDocument: { defaultView: view },
      style: {
        setProperty: writes,
        removeProperty: (name: string) => properties.delete(name),
      },
    } as unknown as HTMLElement;
    const dispose = observeVisibleAnimation(element)!;
    return {
      dispose,
      properties,
      delay: () => properties.get("--visible-animation-delay"),
      frames: () => writes.mock.calls.filter(([name]) => name === "--visible-animation-delay"),
      intersect: (isIntersecting: boolean) => observers.at(-1)!(element, isIntersecting),
    };
  };
  return {
    indicator,
    setVisibility: (next: DocumentVisibilityState) => {
      document.visibilityState = next;
      document.dispatchEvent(new Event("visibilitychange"));
    },
    setReducedMotion: (matches: boolean) => {
      reducedMotion.matches = matches;
      reducedMotion.dispatchEvent(new Event("change"));
    },
    [Symbol.dispose]: () => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    },
  };
}

describe("observeVisibleAnimation", () => {
  it("steps every visible indicator from one timer of at most 8 frames a second", () => {
    using env = setup();
    const first = env.indicator();
    const second = env.indicator();
    expect(vi.getTimerCount()).toBe(0);

    first.intersect(true);
    vi.advanceTimersByTime(VISIBLE_ANIMATION_FRAME_MS * 3);
    second.intersect(true);
    expect(vi.getTimerCount()).toBe(1);
    expect(second.delay()).toBe(first.delay());

    const before = first.frames().length;
    vi.advanceTimersByTime(1_000);
    expect(first.frames().length - before).toBe(8);
    expect(second.delay()).toBe(first.delay());

    first.dispose();
    second.dispose();
    expect(vi.getTimerCount()).toBe(0);
    expect(first.properties.size).toBe(0);
  });

  it("stops the timer while nothing can be seen or motion is reduced", () => {
    using env = setup();
    const { dispose, intersect } = env.indicator();
    intersect(true);
    expect(vi.getTimerCount()).toBe(1);

    intersect(false);
    expect(vi.getTimerCount()).toBe(0);
    intersect(true);
    expect(vi.getTimerCount()).toBe(1);

    env.setVisibility("hidden");
    expect(vi.getTimerCount()).toBe(0);
    env.setVisibility("visible");
    expect(vi.getTimerCount()).toBe(1);

    env.setReducedMotion(true);
    expect(vi.getTimerCount()).toBe(0);
    env.setReducedMotion(false);
    expect(vi.getTimerCount()).toBe(1);
    dispose();
  });

  it("leaves an offscreen indicator untouched while another one runs", () => {
    using env = setup();
    const visible = env.indicator();
    const offscreen = env.indicator();
    visible.intersect(true);
    const before = offscreen.frames().length;
    vi.advanceTimersByTime(1_000);
    expect(offscreen.frames().length).toBe(before);
    visible.dispose();
    offscreen.dispose();
  });
});
