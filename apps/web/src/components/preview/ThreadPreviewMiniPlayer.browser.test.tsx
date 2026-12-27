import "~/index.css";

import { RegistryContext } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { DeviceServiceState } from "@t3tools/contracts/device";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { expect, it, vi } from "vite-plus/test";

import { page, userEvent } from "vite-plus/test/browser";
import { applyPreviewServerSnapshot, resetPreviewStateForTests } from "../../previewStateStore";

import { ComposerCommandMenuLayer } from "../chat/ComposerCommandMenuLayer";
import { act, render } from "../../../test/render";
import {
  previewMiniPlayerSourceKey,
  type PreviewMiniPlayerSource,
  selectThreadPreviewMiniPlayer,
  usePreviewMiniPlayerStore,
} from "../../previewMiniPlayerStore";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { deviceEnvironment } from "../../state/device";
import { deviceStreamScreenAtom } from "../device/deviceStreamScreen";
import { ThreadPreviewMiniPlayer } from "./ThreadPreviewMiniPlayer";

vi.mock(import("../device/DeviceStreamView"), () => ({
  DeviceStreamView: (({ viewId, visible }: { viewId: string; visible: boolean }) => (
    <div data-testid="stream" data-view-id={viewId} data-visible={visible} />
  )) as never,
}));

const threadRef = scopeThreadRef("env-1" as EnvironmentId, ThreadId.make("thread-1"));
const phone: PreviewMiniPlayerSource = {
  kind: "device",
  hostId: "local",
  deviceId: "phone",
  platform: "ios",
  name: "Phone",
};
const phoneKey = previewMiniPlayerSourceKey(phone);

const resizeHandle = (player: HTMLElement, direction: string) =>
  player.querySelector<HTMLElement>(`[data-preview-mini-player-resize="${direction}"]`)!;

const frameOf = (player: HTMLElement) => {
  const { left, top, right, bottom, width, height } = player.getBoundingClientRect();
  return { left, top, right, bottom, width, height };
};

const point = (target: HTMLElement, type: string, x: number, y: number, buttons: number) =>
  act(() =>
    target.dispatchEvent(
      new PointerEvent(type, {
        pointerId: 1,
        pointerType: "mouse",
        isPrimary: true,
        button: type === "pointermove" ? -1 : 0,
        buttons,
        clientX: x,
        clientY: y,
        bubbles: true,
        cancelable: true,
      }),
    ),
  );

function Harness() {
  const miniPlayer = usePreviewMiniPlayerStore((state) =>
    selectThreadPreviewMiniPlayer(state.byThreadKey, threadRef),
  );
  return miniPlayer ? (
    <ThreadPreviewMiniPlayer threadRef={threadRef} miniPlayer={miniPlayer} />
  ) : null;
}

it("holds the floating frame through a source change and stops on interruption", async () => {
  using _state = vi
    .spyOn(deviceEnvironment, "state")
    .mockReturnValue(Atom.make<AsyncResult.AsyncResult<DeviceServiceState>>(AsyncResult.initial()));
  using _store = {
    [Symbol.dispose]: () => usePreviewMiniPlayerStore.getState().removeThread(threadRef),
  };
  usePreviewMiniPlayerStore.getState().open(threadRef, phone);
  usePreviewMiniPlayerStore.getState().setFloating(threadRef, phoneKey, true);
  await using _screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <Harness />
    </RegistryContext.Provider>,
  );
  const player = document.body.querySelector<HTMLElement>("[data-preview-presentation=window]")!;
  expect(player.querySelectorAll("[data-preview-mini-player-resize]")).toHaveLength(8);
  const handle = (direction: string) => resizeHandle(player, direction);
  const rect = () => {
    const { left, top, right, bottom } = player.getBoundingClientRect();
    return { left, top, right, bottom };
  };
  const viewId = page.getByTestId("stream").element().getAttribute("data-view-id")!;
  const screenAtom = deviceStreamScreenAtom(viewId);
  using _screenSize = { [Symbol.dispose]: () => appAtomRegistry.set(screenAtom, null) };
  const portrait = rect();

  // Held without moving while the device rotates: the frame waits for the release.
  await point(handle("northwest"), "pointerdown", portrait.left, portrait.top, 1);
  await act(() =>
    appAtomRegistry.set(screenAtom, {
      width: 1_000,
      height: 2_000,
      orientation: "landscape_left",
    }),
  );
  expect(rect()).toEqual(portrait);

  // The release never arrived, so the next buttonless move ends the gesture where it was held.
  await point(handle("northwest"), "pointermove", portrait.left - 200, portrait.top - 200, 0);
  const landscape = rect();
  expect({ right: landscape.right, bottom: landscape.bottom }).toEqual({
    right: portrait.right,
    bottom: portrait.bottom,
  });
  expect(landscape.right - landscape.left).toBe(2 * (landscape.bottom - landscape.top));
  await point(handle("northwest"), "pointermove", portrait.left - 300, portrait.top - 300, 1);
  expect(rect()).toEqual(landscape);

  await point(handle("west"), "pointerdown", landscape.left, landscape.top + 10, 1);
  await act(() => window.dispatchEvent(new Event("blur")));
  await point(handle("west"), "pointermove", landscape.left - 100, landscape.top + 10, 1);
  expect(rect()).toEqual(landscape);
});

it("stops the device stream while the window is hidden", async () => {
  using _state = vi
    .spyOn(deviceEnvironment, "state")
    .mockReturnValue(Atom.make<AsyncResult.AsyncResult<DeviceServiceState>>(AsyncResult.initial()));
  const store = usePreviewMiniPlayerStore.getState();
  using _store = { [Symbol.dispose]: () => store.removeThread(threadRef) };
  let visibility: DocumentVisibilityState = "visible";
  using _visibility = vi
    .spyOn(document, "visibilityState", "get")
    .mockImplementation(() => visibility);
  const show = (next: DocumentVisibilityState) =>
    act(() => {
      visibility = next;
      document.dispatchEvent(new Event("visibilitychange"));
    });
  store.open(threadRef, phone);
  await using screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <Harness />
    </RegistryContext.Provider>,
  );
  const stream = page.elementLocator(document.body).getByTestId("stream");
  await expect.element(stream).toHaveAttribute("data-visible", "true");
  await show("hidden");
  await expect.element(stream).toHaveAttribute("data-visible", "false");
  await show("visible");
  await expect.element(stream).toHaveAttribute("data-visible", "true");
  await screen.unmount();
});

it("resizes the inset device from the pane's top-right corner", async () => {
  using _state = vi
    .spyOn(deviceEnvironment, "state")
    .mockReturnValue(Atom.make<AsyncResult.AsyncResult<DeviceServiceState>>(AsyncResult.initial()));
  const store = usePreviewMiniPlayerStore.getState();
  using _store = { [Symbol.dispose]: () => store.removeThread(threadRef) };
  store.open(threadRef, phone);
  const container = document.createElement("div");
  container.style.cssText = "position:fixed;left:70px;top:40px;width:800px;height:900px";
  await using screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <Harness />
    </RegistryContext.Provider>,
    { container },
  );
  const player = screen.container.querySelector<HTMLElement>("[data-preview-presentation=mini]")!;
  const rect = () => frameOf(player);
  const expectAnchored = () => {
    expect(rect().right).toBe(container.getBoundingClientRect().right - 12);
    expect(rect().top).toBe(container.getBoundingClientRect().top + 12);
  };

  for (const { direction, dx, dy } of [
    { direction: "south", dx: 0, dy: 160 },
    { direction: "west", dx: -80, dy: 0 },
    { direction: "southwest", dx: -80, dy: 160 },
  ]) {
    const start = rect();
    const handle = resizeHandle(player, direction);
    await point(handle, "pointerdown", start.left, start.bottom, 1);
    await point(handle, "pointermove", start.left + dx, start.bottom + dy, 1);
    const grown = rect();
    expect(grown.width).toBeGreaterThan(start.width);
    expect(grown.bottom).toBeGreaterThan(start.bottom);
    expectAnchored();
    await point(handle, "pointerup", start.left + dx, start.bottom + dy, 0);

    await point(handle, "pointerdown", grown.left, grown.bottom, 1);
    await point(handle, "pointermove", grown.left - dx / 2, grown.bottom - dy / 2, 1);
    expect(rect().width).toBeLessThan(grown.width);
    expectAnchored();
    await point(handle, "pointerup", grown.left - dx / 2, grown.bottom - dy / 2, 0);
  }
  expect(player.querySelectorAll("[data-preview-mini-player-resize]")).toHaveLength(3);
  expect(
    selectThreadPreviewMiniPlayer(usePreviewMiniPlayerStore.getState().byThreadKey, threadRef),
  ).toMatchObject({ position: null });

  const width = rect().width;
  container.style.width = "220px";
  await vi.waitFor(() => {
    expectAnchored();
    expect(rect().width).toBe(196);
  });
  container.style.width = "900px";
  await vi.waitFor(() => {
    expectAnchored();
    expect(rect().width).toBe(width);
  });

  const viewId = screen.getByTestId("stream").element().getAttribute("data-view-id")!;
  const screenAtom = deviceStreamScreenAtom(viewId);
  using _screenSize = { [Symbol.dispose]: () => appAtomRegistry.set(screenAtom, null) };
  const portrait = rect();
  const south = resizeHandle(player, "south");
  await point(south, "pointerdown", portrait.left, portrait.bottom, 1);
  await act(() =>
    appAtomRegistry.set(screenAtom, { width: 1000, height: 2000, orientation: "landscape_left" }),
  );
  expect(rect()).toEqual(portrait);
  await point(south, "pointerup", portrait.left, portrait.bottom, 0);
  expectAnchored();
  expect(rect().width).toBe(portrait.width);
  expect(rect().height).toBe(Math.round(portrait.width / 2));
});

it("returns a dragged device window to the pane and restores both presentations from fullscreen", async () => {
  using _state = vi
    .spyOn(deviceEnvironment, "state")
    .mockReturnValue(Atom.make<AsyncResult.AsyncResult<DeviceServiceState>>(AsyncResult.initial()));
  const store = usePreviewMiniPlayerStore.getState();
  using _store = { [Symbol.dispose]: () => store.removeThread(threadRef) };
  store.open(threadRef, phone);
  const container = document.createElement("div");
  container.style.cssText = "position:fixed;left:100px;top:50px;width:640px;height:600px";
  await using _screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <Harness />
    </RegistryContext.Provider>,
    { container },
  );
  const player = (presentation: string) =>
    document.querySelector<HTMLElement>(`[data-preview-presentation="${presentation}"]`)!;
  const click = (name: string) =>
    act(() =>
      (page.getByRole("button", { name, exact: true }).element() as HTMLButtonElement).click(),
    );
  const roundTripFullscreen = async () => {
    await click("Expand preview to full screen");
    const frame = player("fullscreen").getBoundingClientRect();
    expect([frame.left, frame.top, frame.width, frame.height]).toEqual([
      0,
      0,
      window.innerWidth,
      window.innerHeight,
    ]);
    await click("Exit full screen");
  };
  const pill = (buttonName: string) =>
    page.getByRole("button", { name: buttonName, exact: true }).element().parentElement!;

  await click("Open floating device window");
  const floating = player("window");
  const initial = floating.getBoundingClientRect();
  expect(initial.right).toBe(window.innerWidth - 12);
  const dragPill = pill("Return to small preview");
  await point(dragPill, "pointerdown", initial.right - 16, initial.top + 16, 1);
  await point(dragPill, "pointermove", 0, 180, 1);
  await point(dragPill, "pointerup", 0, 180, 0);
  const dragged = frameOf(floating);
  expect(dragged.left).toBe(12);
  await roundTripFullscreen();
  expect(frameOf(player("window"))).toEqual(dragged);

  await click("Return to small preview");
  const inset = frameOf(player("mini"));
  expect(inset.right).toBe(container.getBoundingClientRect().right - 12);
  expect(inset.top).toBe(container.getBoundingClientRect().top + 12);
  const insetPill = pill("Open floating device window");
  await point(insetPill, "pointerdown", inset.right - 16, inset.top + 16, 1);
  await point(insetPill, "pointermove", 0, 240, 1);
  await point(insetPill, "pointerup", 0, 240, 0);
  expect(frameOf(player("mini"))).toEqual(inset);
  await roundTripFullscreen();
  expect(frameOf(player("mini"))).toEqual(inset);
  await click("Open floating device window");
  expect(frameOf(player("window"))).toEqual(dragged);
});

it("keeps the draft focused through a floating browser fullscreen round trip", async () => {
  const store = usePreviewMiniPlayerStore.getState();
  using _store = {
    [Symbol.dispose]() {
      store.removeThread(threadRef);
      resetPreviewStateForTests();
    },
  };
  applyPreviewServerSnapshot(threadRef, {
    threadId: threadRef.threadId,
    tabId: "tab",
    navStatus: { _tag: "Idle" },
    canGoBack: false,
    canGoForward: false,
    updatedAt: "2026-01-01T00:00:00.000Z",
  });
  store.open(threadRef, "tab");
  store.setFloating(threadRef, "tab", true);
  await using screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <textarea aria-label="Draft" />
      <Harness />
    </RegistryContext.Provider>,
  );
  const draft = screen.getByRole("textbox", { name: "Draft" });
  draft.element().focus();
  await userEvent.keyboard("before");
  await page.getByRole("button", { name: "Expand preview to full screen" }).click();
  await page.getByRole("button", { name: "Exit full screen" }).click();
  await userEvent.keyboard(" after");
  await expect.element(draft).toHaveValue("before after");
});

it("paints the composer suggestion menu over the floating player", async () => {
  using _state = vi
    .spyOn(deviceEnvironment, "state")
    .mockReturnValue(Atom.make<AsyncResult.AsyncResult<DeviceServiceState>>(AsyncResult.initial()));
  using _store = {
    [Symbol.dispose]: () => usePreviewMiniPlayerStore.getState().removeThread(threadRef),
  };
  usePreviewMiniPlayerStore.getState().open(threadRef, phone);
  const container = document.createElement("div");
  container.style.cssText = "display:flex;height:100vh";
  const composer = document.createElement("div");
  composer.dataset.chatComposerForm = "true";
  composer.style.cssText =
    "position:fixed;left:0;right:0;bottom:0;height:80px;--chat-composer-drawer-inset:0rem";
  document.body.append(composer);
  using _composer = { [Symbol.dispose]: () => composer.remove() };
  await using screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <Harness />
      <ComposerCommandMenuLayer anchor={composer}>
        <div data-testid="menu" style={{ height: 600 }} />
      </ComposerCommandMenuLayer>
    </RegistryContext.Provider>,
    { container },
  );
  const player = screen.container.querySelector<HTMLElement>("[data-preview-mini-player]")!;
  const menu = document.querySelector<HTMLElement>("[data-testid=menu]")!;
  const a = player.getBoundingClientRect();
  const b = menu.getBoundingClientRect();
  const x = (Math.max(a.left, b.left) + Math.min(a.right, b.right)) / 2;
  const y = (Math.max(a.top, b.top) + Math.min(a.bottom, b.bottom)) / 2;
  expect(x).toBeLessThan(Math.min(a.right, b.right));
  expect(menu.contains(document.elementFromPoint(x, y))).toBe(true);
});
