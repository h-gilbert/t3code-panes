import { useGT, useMessages } from "gt-react";

import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { previewPdfAssetUrl } from "@t3tools/shared/preview";
import { useEnvironmentHttpBaseUrl } from "~/state/environments";
import { observeResize } from "~/lib/observeResize";
import { DeviceMiniPlayer } from "./DeviceMiniPlayer";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { FILL_PREVIEW_VIEWPORT } from "@t3tools/contracts/preview";
import { Maximize2Icon, Minimize2Icon, PictureInPicture2, XIcon } from "lucide-react";
import {
  type PointerEvent as ReactPointerEvent,
  use,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { commitBrowserViewportChange } from "~/browser/browserViewportActions";
import type { BrowserViewportResizeDirection } from "~/browser/browserViewportLayout";
import {
  findActiveBrowserRecordingRuntimeTabId,
  useActiveBrowserRecordingTabIds,
} from "~/browser/browserRecording";
import { BrowserSurfaceSlot } from "~/browser/BrowserSurfaceSlot";
import { previewRuntimeTabId } from "~/browser/previewRuntimeTabId";
import { useRendersServerTabNatively } from "~/browser/previewRuntime";
import { ServerBrowserSurface } from "~/browser/ServerBrowserSurface";
import { Button } from "~/components/ui/button";
import { toastManager } from "~/components/ui/toast";
import { OwnerWindowContext } from "~/lib/ownerWindow";
import { useThreadPreviewState, whenPreviewTabKnown } from "~/previewStateStore";
import {
  browserMiniPlayerSource,
  previewMiniPlayerSourceKey,
  previewMiniPlayerSourceThreadRef,
  type PreviewMiniPlayerState,
  selectThreadPreviewMiniPlayer,
  usePreviewMiniPlayerStore,
} from "~/previewMiniPlayerStore";
import { previewEnvironment } from "~/state/preview";
import { useAtomCommand } from "~/state/use-atom-command";
import { closePreviewSession } from "./closePreviewSession";
import { showPreviewPopup } from "./showPreviewPopup";
import {
  resizeFloatingPreviewFrame,
  clampPreviewMiniPlayerPosition,
  clampPreviewMiniPlayerSize,
  PREVIEW_MINI_PLAYER_DEFAULT_SIZE,
  PREVIEW_MINI_PLAYER_EDGE_GAP,
} from "./previewMiniPlayerLayout";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { msg } from "gt-react";
import { PreviewView } from "./PreviewView";
import { showBrowserInset } from "./showBrowserInset";

interface DragState {
  readonly pointerId: number;
  readonly pointerType: string;
  readonly pointerX: number;
  readonly pointerY: number;
  readonly playerX: number;
  readonly playerY: number;
  readonly width: number;
  readonly height: number;
  readonly containerWidth: number;
  readonly containerHeight: number;
}

interface ResizeState {
  readonly direction: BrowserViewportResizeDirection;
  readonly pointerId: number;
  readonly pointerX: number;
  readonly pointerY: number;
  readonly playerX: number;
  readonly playerY: number;
  readonly width: number;
  readonly height: number;
}

const RESIZE_HANDLES: ReadonlyArray<{
  direction: BrowserViewportResizeDirection;
  className: string;
  label: string;
}> = [
  {
    direction: "north",
    className: "inset-x-0 -top-1 h-2 cursor-ns-resize",
    label: msg("Resize floating preview north"),
  },
  {
    direction: "south",
    className: "inset-x-0 -bottom-1 h-2 cursor-ns-resize",
    label: msg("Resize floating preview south"),
  },
  {
    direction: "west",
    className: "inset-y-0 -left-1 w-2 cursor-ew-resize",
    label: msg("Resize floating preview west"),
  },
  {
    direction: "east",
    className: "inset-y-0 -right-1 w-2 cursor-ew-resize",
    label: msg("Resize floating preview east"),
  },
  {
    direction: "northwest",
    className: "-left-2 -top-2 size-4 cursor-nwse-resize",
    label: msg("Resize floating preview northwest"),
  },
  {
    direction: "northeast",
    className: "-right-2 -top-2 size-4 cursor-nesw-resize",
    label: msg("Resize floating preview northeast"),
  },
  {
    direction: "southwest",
    className: "-bottom-2 -left-2 size-4 cursor-nesw-resize",
    label: msg("Resize floating preview southwest"),
  },
  {
    direction: "southeast",
    className: "-bottom-2 -right-2 size-4 cursor-nwse-resize",
    label: msg("Resize floating preview southeast"),
  },
];

interface BrowserProps {
  readonly threadRef: ScopedThreadRef;
  readonly tabId: string;
  readonly miniPlayer: PreviewMiniPlayerState;
}

function BrowserMiniPlayer({
  threadRef: hostRef,
  tabId,
  miniPlayer: initialMiniPlayer,
}: BrowserProps) {
  const gt = useGT();
  const resolve = useMessages();
  const view = use(OwnerWindowContext) ?? (typeof window === "undefined" ? null : window);
  const miniPlayer = usePreviewMiniPlayerStore((state) =>
    selectThreadPreviewMiniPlayer(state.byThreadKey, hostRef),
  );
  const threadRef = previewMiniPlayerSourceThreadRef(
    hostRef,
    (miniPlayer ?? initialMiniPlayer).source,
  );
  const foreign = threadRef !== hostRef;
  const httpBaseUrl = useEnvironmentHttpBaseUrl(threadRef.environmentId);
  const [anchorLayout, setAnchorLayout] = useState(0);
  const rootRef = useRef<HTMLElement | null>(null);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const dragFrameRef = useRef<number | null>(null);
  const pendingPositionRef = useRef<{ x: number; y: number } | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const resizeRef = useRef<ResizeState | null>(null);
  const inFront = usePreviewMiniPlayerStore(
    (state) => state.frontThreadKey === scopedThreadKey(hostRef),
  );
  const windowLayer = inFront ? 120 : 110;
  const previewState = useThreadPreviewState(threadRef);
  const snapshot = previewState.sessions[tabId] ?? null;
  const hasPreview = snapshot !== null;
  const nativeServerTab = useRendersServerTabNatively(threadRef.environmentId, snapshot);
  const serverTab = snapshot?.runtime === "server" && !nativeServerTab;
  const runtimeTabId = previewRuntimeTabId(threadRef, previewState.serverEpoch, tabId);
  const recordingTabIds = useActiveBrowserRecordingTabIds();
  const recording =
    recordingTabIds.has(runtimeTabId) ||
    findActiveBrowserRecordingRuntimeTabId(threadRef, tabId) !== null;
  const desktopOverlay = previewState.desktopByTabId[tabId] ?? null;
  const position =
    miniPlayer?.source.kind === "browser" && miniPlayer.source.tabId === tabId
      ? miniPlayer.position
      : null;
  const size =
    miniPlayer?.source.kind === "browser" && miniPlayer.source.tabId === tabId && miniPlayer.size
      ? miniPlayer.size
      : PREVIEW_MINI_PLAYER_DEFAULT_SIZE;
  const maximized =
    miniPlayer?.source.kind === "browser" &&
    miniPlayer.source.tabId === tabId &&
    miniPlayer.maximized;
  const floating = Boolean(
    miniPlayer?.source.kind === "browser" &&
    miniPlayer.source.tabId === tabId &&
    miniPlayer.floating,
  );
  const compact = !floating && !maximized;
  const closePreview = useAtomCommand(previewEnvironment.close, {
    reportFailure: false,
  });
  const closeBrowser = () => {
    usePreviewMiniPlayerStore.getState().close(hostRef);
    void closePreviewSession({
      closePreview,
      snapshot,
      tabId,
      threadRef,
    }).then((result) => {
      if (result._tag === "Failure") {
        toastManager.add({
          type: "error",
          title: gt`Unable to close the browser`,
          description: gt`The preview session could not be closed. It may already be gone.`,
        });
      }
    });
  };

  const resetViewportToWindow = () => {
    if ((snapshot?.viewport ?? FILL_PREVIEW_VIEWPORT)._tag === "fill") return;
    void commitBrowserViewportChange(
      { threadRef, tabId, runtimeTabId },
      FILL_PREVIEW_VIEWPORT,
    ).catch(() => undefined);
  };

  const toggleMaximized = () => {
    if (compact && !maximized) resetViewportToWindow();
    usePreviewMiniPlayerStore.getState().setMaximized(hostRef, tabId, !maximized);
  };

  const toggleFloating = () => {
    const store = usePreviewMiniPlayerStore.getState();
    if (compact && !floating) resetViewportToWindow();
    if (!floating && !miniPlayer?.size) {
      store.resize(hostRef, tabId, { width: 800, height: 560 });
    }
    store.setFloating(hostRef, tabId, !floating);
    store.setMaximized(hostRef, tabId, false);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Observe the pane anchor DOM size for compact preview placement.
  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    if (!compact || !hasPreview || !anchor) return;
    return observeResize(anchor, () => setAnchorLayout((version) => version + 1));
  }, [compact, hasPreview]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Clamp the floating window to the browser viewport on resize.
  useLayoutEffect(() => {
    if (!floating || maximized || !hasPreview || !view) return;
    const clampAndMove = () => {
      const root = rootRef.current;
      if (!root) return;
      const container = { width: view.innerWidth, height: view.innerHeight };
      const current = selectThreadPreviewMiniPlayer(
        usePreviewMiniPlayerStore.getState().byThreadKey,
        hostRef,
      );
      const nextSize = clampPreviewMiniPlayerSize(
        current?.size ?? PREVIEW_MINI_PLAYER_DEFAULT_SIZE,
        container,
      );
      const anchor = anchorRef.current?.getBoundingClientRect();
      const nextPosition = clampPreviewMiniPlayerPosition(
        current?.position ?? {
          x: (anchor?.right ?? container.width) - nextSize.width - PREVIEW_MINI_PLAYER_EDGE_GAP,
          y: (anchor?.top ?? 0) + PREVIEW_MINI_PLAYER_EDGE_GAP,
        },
        container,
        nextSize,
      );
      usePreviewMiniPlayerStore.getState().resize(hostRef, tabId, nextSize);
      usePreviewMiniPlayerStore.getState().move(hostRef, tabId, nextPosition);
    };
    clampAndMove();
    view.addEventListener("resize", clampAndMove);
    return () => view.removeEventListener("resize", clampAndMove);
  }, [floating, hasPreview, hostRef, maximized, tabId, view]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Cancel pending browser animation frames when the drag surface changes or unmounts.
  useLayoutEffect(
    () => {
      return () => {
        if (dragFrameRef.current !== null)
          (view ?? window).cancelAnimationFrame(dragFrameRef.current);
        dragFrameRef.current = null;
        pendingPositionRef.current = null;
        dragRef.current = null;
      };
    },
    // eslint-disable-next-line react/exhaustive-effect-dependencies -- Changing the surface or its presentation must cancel the previous drag even before another pointer event.
    [tabId, hostRef, floating, maximized, view],
  );

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !floating || maximized) return;
    const root = rootRef.current;
    if (!root) return;
    const rootRect = root.getBoundingClientRect();
    dragRef.current = {
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      pointerX: event.clientX,
      pointerY: event.clientY,
      playerX: rootRect.left,
      playerY: rootRect.top,
      width: rootRect.width,
      height: rootRect.height,
      containerWidth: view?.innerWidth ?? 0,
      containerHeight: view?.innerHeight ?? 0,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if ((event.buttons & 1) === 0) {
      endDrag(event);
      return;
    }
    const next = clampPreviewMiniPlayerPosition(
      {
        x: drag.playerX + event.clientX - drag.pointerX,
        y: drag.playerY + event.clientY - drag.pointerY,
      },
      { width: drag.containerWidth, height: drag.containerHeight },
      { width: drag.width, height: drag.height },
    );
    pendingPositionRef.current = next;
    if (dragFrameRef.current !== null) return;
    dragFrameRef.current = (view ?? window).requestAnimationFrame(() => {
      dragFrameRef.current = null;
      const pending = pendingPositionRef.current;
      pendingPositionRef.current = null;
      if (pending) usePreviewMiniPlayerStore.getState().move(hostRef, tabId, pending);
    });
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (dragFrameRef.current !== null) (view ?? window).cancelAnimationFrame(dragFrameRef.current);
    dragFrameRef.current = null;
    const pending = pendingPositionRef.current;
    pendingPositionRef.current = null;
    if (pending) usePreviewMiniPlayerStore.getState().move(hostRef, tabId, pending);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleResizePointerDown = (
    event: ReactPointerEvent<HTMLButtonElement>,
    direction: BrowserViewportResizeDirection,
  ) => {
    if (event.button !== 0 || !floating || maximized) return;
    const root = rootRef.current;
    if (!root) return;
    const rootRect = root.getBoundingClientRect();
    resizeRef.current = {
      direction,
      pointerId: event.pointerId,
      pointerX: event.clientX,
      pointerY: event.clientY,
      playerX: rootRect.left,
      playerY: rootRect.top,
      width: root.offsetWidth,
      height: root.offsetHeight,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
    event.stopPropagation();
  };

  const handleResizePointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const resize = resizeRef.current;
    const root = rootRef.current;
    if (!resize || resize.pointerId !== event.pointerId || !root) {
      return;
    }
    if ((event.buttons & 1) === 0) {
      endResize(event);
      return;
    }
    const next = resizeFloatingPreviewFrame({
      start: { x: resize.playerX, y: resize.playerY, width: resize.width, height: resize.height },
      direction: resize.direction,
      delta: { x: event.clientX - resize.pointerX, y: event.clientY - resize.pointerY },
      container: { width: view?.innerWidth ?? 0, height: view?.innerHeight ?? 0 },
    });
    const store = usePreviewMiniPlayerStore.getState();
    store.resize(hostRef, tabId, { width: next.width, height: next.height });
    store.move(hostRef, tabId, { x: next.x, y: next.y });
  };

  const endResize = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (resizeRef.current?.pointerId !== event.pointerId) return;
    resizeRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  if (!snapshot || miniPlayer?.source.kind !== "browser" || miniPlayer.source.tabId !== tabId)
    return null;

  const player = (
    <section
      ref={rootRef}
      aria-label={compact ? gt`Browser preview` : gt`Floating browser preview`}
      data-preview-mini-player={tabId}
      data-preview-presentation={maximized ? "fullscreen" : floating ? "window" : "mini"}
      onPointerDownCapture={() => {
        if (!compact) usePreviewMiniPlayerStore.getState().bringToFront(hostRef);
      }}
      className={
        maximized
          ? "pointer-events-none fixed z-100 flex select-none flex-col bg-background"
          : compact
            ? "pointer-events-none absolute z-100 flex select-none flex-col shadow-xl"
            : "pointer-events-none fixed z-100 flex select-none flex-col shadow-xl"
      }
      style={{
        zIndex: compact ? 100 : windowLayer,
        ...(maximized
          ? {
              left: 0,
              right: 0,
              top: 0,
              bottom: 0,
            }
          : compact
            ? {
                right: PREVIEW_MINI_PLAYER_EDGE_GAP,
                top: PREVIEW_MINI_PLAYER_EDGE_GAP,
                width: PREVIEW_MINI_PLAYER_DEFAULT_SIZE.width,
                height: PREVIEW_MINI_PLAYER_DEFAULT_SIZE.height,
              }
            : position
              ? { left: position.x, top: position.y, width: size.width, height: size.height }
              : {
                  right: PREVIEW_MINI_PLAYER_EDGE_GAP,
                  top: PREVIEW_MINI_PLAYER_EDGE_GAP,
                  width: size.width,
                  height: size.height,
                }),
      }}
    >
      {/* Always-visible chrome. Sits ABOVE the surface slot rather than over
          it: on desktop the guest page is a native view composited above the
          DOM, so any control overlapping that rect can never be hovered or
          clicked. */}
      <div
        className={
          "pointer-events-auto flex h-8 shrink-0 items-center gap-0.5 border border-b-0 border-border/80 bg-popover px-1.5 " +
          (maximized ? "" : "rounded-t-xl ") +
          (floating && !maximized ? "cursor-grab active:cursor-grabbing" : "")
        }
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
      >
        {Object.keys(previewState.sessions).length > 1 ? (
          <select
            aria-label={gt`Browser tab`}
            value={tabId}
            className="min-w-0 flex-1 truncate bg-transparent pl-1 text-2xs text-muted-foreground outline-none"
            onPointerDown={(event) => event.stopPropagation()}
            onChange={(event) =>
              foreign
                ? usePreviewMiniPlayerStore
                    .getState()
                    .open(hostRef, browserMiniPlayerSource(event.target.value, threadRef.threadId))
                : showBrowserInset(hostRef, event.target.value)
            }
          >
            {Object.values(previewState.sessions).map((session) => (
              <option key={session.tabId} value={session.tabId}>
                {session.navStatus._tag === "Idle"
                  ? gt`Browser`
                  : session.navStatus.title.trim() || session.navStatus.url.trim() || gt`Browser`}
              </option>
            ))}
          </select>
        ) : (
          <span className="min-w-0 flex-1 truncate pl-1 text-2xs text-muted-foreground">
            {snapshot.navStatus._tag === "Idle"
              ? gt`Browser`
              : snapshot.navStatus.title.trim() || snapshot.navStatus.url.trim() || gt`Browser`}
          </span>
        )}
        {recording ? (
          <span
            role="status"
            aria-label={gt`Recording browser preview`}
            className="shrink-0 rounded-full bg-error size-2"
          />
        ) : null}
        <SharedTooltipTrigger
          render={
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={floating ? gt`Return to small preview` : gt`Open floating browser window`}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={toggleFloating}
            />
          }
          side="bottom"
          label={floating ? gt`Return to small preview` : gt`Open floating browser window`}
        >
          <PictureInPicture2 />
        </SharedTooltipTrigger>
        <SharedTooltipTrigger
          render={
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={maximized ? gt`Exit full screen` : gt`Expand preview to full screen`}
              onPointerDown={(event) => {
                event.stopPropagation();
                event.preventDefault();
              }}
              onClick={toggleMaximized}
            />
          }
          side="bottom"
          label={maximized ? gt`Exit full screen` : gt`Full screen`}
        >
          {maximized ? <Minimize2Icon /> : <Maximize2Icon />}
        </SharedTooltipTrigger>
        <SharedTooltipTrigger
          render={
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={gt`Close browser`}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={closeBrowser}
            />
          }
          side="bottom"
          label={gt`Close browser`}
        >
          <XIcon />
        </SharedTooltipTrigger>
      </div>

      <div className="relative min-h-0 flex-1">
        <div className="absolute inset-0 z-[29] bg-muted" />
        {!compact ? (
          <div className="pointer-events-auto absolute inset-0 z-[30] flex">
            <PreviewView
              threadRef={threadRef}
              tabId={tabId}
              visible
              insetPresentation
              surfaceZIndex={windowLayer + 1}
            />
          </div>
        ) : serverTab ? (
          <div className="pointer-events-auto absolute inset-0 z-[30]">
            <ServerBrowserSurface
              environmentId={threadRef.environmentId}
              threadId={threadRef.threadId}
              tabId={tabId}
              pdfUrl={
                snapshot?.navStatus._tag === "Success"
                  ? previewPdfAssetUrl(snapshot.navStatus.url, httpBaseUrl)
                  : null
              }
              visible
              // The inset scales the page down; resizing it would reflow the page to phone width.
              followSize={false}
              controlPosition="bottom"
              onPopup={(popupTabId) =>
                foreign
                  ? whenPreviewTabKnown(threadRef, popupTabId, () =>
                      usePreviewMiniPlayerStore
                        .getState()
                        .open(hostRef, browserMiniPlayerSource(popupTabId, threadRef.threadId)),
                    )
                  : showPreviewPopup(threadRef, popupTabId, "floating")
              }
              className="size-full"
            />
          </div>
        ) : (
          <BrowserSurfaceSlot
            tabId={runtimeTabId}
            // Presenting a tab another window owns is what moves it here.
            visible={Boolean(desktopOverlay?.hasWebContents || desktopOverlay?.hostedElsewhere)}
            cornerRadius={0}
            fitSourceContent={compact}
            fillContainer={!compact}
            zIndex={compact ? 110 : windowLayer + 1}
            layoutVersion={
              compact
                ? `compact:${anchorLayout}`
                : maximized
                  ? "maximized"
                  : position
                    ? `${position.x}:${position.y}`
                    : "initial"
            }
            className="absolute inset-0"
          />
        )}
        <div className="pointer-events-none absolute inset-0 z-[31] ring-1 ring-inset ring-border/80" />
        {compact && !serverTab && !desktopOverlay?.hasWebContents ? (
          <div className="pointer-events-none absolute inset-0 z-[32] flex items-center justify-center bg-muted text-xs text-muted-foreground">
            {desktopOverlay?.hostedElsewhere
              ? gt`Showing in another window…`
              : gt`Reconnecting preview…`}
          </div>
        ) : null}
      </div>
      {floating && !maximized
        ? RESIZE_HANDLES.map(({ direction, className, label }) => (
            <button
              key={direction}
              type="button"
              aria-label={resolve(label)}
              className={`pointer-events-auto absolute z-[130] touch-none ${className}`}
              onPointerDown={(event) => handleResizePointerDown(event, direction)}
              onPointerMove={handleResizePointerMove}
              onPointerUp={endResize}
              onPointerCancel={endResize}
              onLostPointerCapture={endResize}
            />
          ))
        : null}
    </section>
  );

  return (
    <>
      <div ref={anchorRef} className="pointer-events-none absolute inset-0" aria-hidden="true" />
      {compact ? player : createPortal(player, document.body)}
    </>
  );
}

export function ThreadPreviewMiniPlayer({
  threadRef,
  miniPlayer,
  bottomInset = 0,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly miniPlayer: PreviewMiniPlayerState;
  readonly bottomInset?: number;
}) {
  const { source } = miniPlayer;
  return source.kind === "browser" ? (
    <BrowserMiniPlayer
      key={source.tabId}
      threadRef={threadRef}
      tabId={source.tabId}
      miniPlayer={miniPlayer}
    />
  ) : (
    <DeviceMiniPlayer
      key={previewMiniPlayerSourceKey(source)}
      threadRef={threadRef}
      source={source}
      miniPlayer={miniPlayer}
      bottomInset={bottomInset}
    />
  );
}
