import { GlobalVoiceInputIndicator } from "./chat/GlobalVoiceInputIndicator";
import { readCurrentWorkspaceTarget } from "../lib/currentWorkspaceTarget";
import { useProjects } from "../state/entities";

import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react";
import * as Schema from "effect/Schema";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  useLocation,
  useMatches,
  useNavigate,
  useParams,
  useRouter,
  type AnyRouter,
} from "@tanstack/react-router";

import { moveWorkspaceFocus, workspaceAreaProps } from "../lib/workspaceFocus";
import { isCommandPaletteOpen } from "../commandPaletteBus";
import {
  releaseThreadUndoShortcut,
  threadUndoClaimsShortcut,
  undoLatestThreadAction,
} from "../hooks/showThreadUndoNotice";
import { getLocalStorageItem, removeLocalStorageItem } from "../hooks/useLocalStorage";
import {
  isRichTextBoldShortcut,
  isSidebarToggleShortcut,
  resolveShortcutCommand,
  shortcutLabelForCommand,
} from "../keybindings";
import { isEditableFocused } from "../lib/editableFocus";
import { isPreviewFocused } from "../lib/previewFocus";
import { isTerminalFocused } from "../lib/terminalFocus";
import { isModelPickerOpen } from "../modelPickerVisibility";
import { navigateHistory } from "../navigationHistory";
import { isRightPanelOpen, selectActiveRightPanel, useRightPanelStore } from "../rightPanelStore";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "../terminalUiStateStore";
import { ThreadLinkPrompt } from "./promptLinks/ThreadLinkPrompt";
import { Sheet, SheetPopup, SheetTitle } from "./ui/sheet";
import { resolveThreadRouteTarget } from "../threadRoutes";
import { cn } from "../lib/utils";
import { readPagePanelRef } from "../state/pagePanel";
import { primaryServerKeybindingsAtom } from "../state/server";
import {
  DEFAULT_WORKSPACE_KEY,
  selectProjectWorkspaceLayout,
  useWorkspacePaneStore,
  isWorkspacePath,
} from "../workspacePaneStore";
import { focusThreadInOtherWindow } from "../workspaceWindowSync";
import { resolveRetainedWorkspaceKey } from "../workspaceRouteRetention";
import { ProjectPaneWorkspace } from "../routes/_chat.workspace";
import { HiddenThreadContext } from "./chat/backgroundThread";
import { useEnvironmentIdentificationMode } from "../hooks/useSettings";
import { useDesktopFullscreen } from "../hooks/useDesktopFullscreen";
import { useClientSettings } from "../hooks/useSettings";
import {
  PanelAnimationSuppressionProvider,
  usePanelAnimationSettings,
  usePanelNavigationSuppression,
} from "../panelAnimations";
import { isElectron } from "../env";
import { HistorySwipeNavigation } from "./HistorySwipeNavigation";
import { RecentThreadSwitcher } from "./recentThreads/RecentThreadSwitcher";
import ThreadSidebar from "./Sidebar";
import { SidebarBrandWidthProbe } from "./sidebar/SidebarChrome";
import { isAppModalPage, isSidebarUtilityPage } from "./sidebar/mainAppLocation";
import type { SidebarRouteReveal } from "./sidebar/routeReveal";
import { useSidebarStageBackdropVariant } from "./SidebarStageBackdrop";
import {
  clampThreadSidebarWidth,
  resolveInitialThreadSidebarWidth,
  resolveThreadSidebarMaximumWidth,
  resolveThreadSidebarMinimumWidth,
  THREAD_MAIN_CONTENT_MIN_WIDTH,
  THREAD_SIDEBAR_WIDTH_STORAGE_KEY,
} from "./threadSidebarWidth";
import {
  Sidebar,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useMobileSidebarSheetMounted,
  useSidebar,
  useSidebarVisibility,
} from "./ui/sidebar";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { registerCommands, registerMenuAction } from "../shortcuts/dispatcher";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";

const MACOS_TRAFFIC_LIGHTS_LEFT_INSET = "var(--desktop-window-controls-inset, 90px)";

function subscribeToViewportWidth(onChange: () => void): () => void {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
}

function readViewportWidth(): number {
  return window.innerWidth;
}

function readInitialThreadSidebarWidth(): number {
  try {
    return resolveInitialThreadSidebarWidth(
      getLocalStorageItem(THREAD_SIDEBAR_WIDTH_STORAGE_KEY, Schema.Finite),
    );
  } catch (error) {
    console.error("Could not read persisted thread sidebar width.", error);
    return resolveInitialThreadSidebarWidth(null);
  }
}

function readUsagePageOpen(router: AnyRouter) {
  return router.state.location.pathname === "/usage";
}

function isKeybindingCaptureTarget(event: KeyboardEvent) {
  return event.target instanceof HTMLElement && event.target.closest("[data-keybinding-capture]");
}

function readRoutePanelsOpen(router: AnyRouter) {
  const target = readCurrentWorkspaceTarget(router);
  const routeThreadRef = target?.kind === "server" ? target.threadRef : null;
  if (!routeThreadRef) {
    const rightPanelOpen = isRightPanelOpen(readPagePanelRef(router.state.location.pathname));
    return { terminalOpen: false, previewOpen: false, rightPanelOpen };
  }
  return {
    terminalOpen: selectThreadTerminalUiState(
      useTerminalUiStateStore.getState().terminalUiStateByThreadKey,
      routeThreadRef,
    ).terminalOpen,
    previewOpen:
      selectActiveRightPanel(useRightPanelStore.getState().byThreadKey, routeThreadRef) ===
      "preview",
    rightPanelOpen: isRightPanelOpen(routeThreadRef),
  };
}

function registerNavigationHistoryCommands(router: AnyRouter): () => void {
  return registerCommands(
    {
      "navigation.back": (event) => {
        event.preventDefault();
        event.stopPropagation();
        const location = router.state.location;
        if (isWorkspacePath(location.pathname)) {
          const workspace = location.search.workspace ?? DEFAULT_WORKSPACE_KEY;
          const store = useWorkspacePaneStore.getState();
          const layout = selectProjectWorkspaceLayout(store, workspace);
          if ((layout.backStacks?.[layout.focusedPaneIndex]?.length ?? 0) > 0) {
            store.goBack(workspace, layout.focusedPaneIndex);
            return;
          }
        }
        navigateHistory("back");
      },
      "navigation.forward": (event) => {
        event.preventDefault();
        event.stopPropagation();
        navigateHistory("forward");
      },
    },
    {
      capture: true,
      when: (event) => !isKeybindingCaptureTarget(event),
      context: () => ({
        ...readRoutePanelsOpen(router),
        usagePageOpen: readUsagePageOpen(router),
      }),
    },
  );
}

// Capture phase, so F6 also leaves widgets that swallow keys, such as the terminal.
function registerWorkspaceFocusCommands(router: AnyRouter): () => void {
  const move = (direction: 1 | -1) => (event: KeyboardEvent) => {
    if (event.isComposing) return false;
    // Inside a dialog the move is refused, but the key is still consumed.
    event.preventDefault();
    event.stopPropagation();
    moveWorkspaceFocus(direction);
  };
  const disposers = [
    registerCommands(
      { "workspace.focusNext": move(1), "workspace.focusPrevious": move(-1) },
      {
        capture: true,
        when: (event) => !isKeybindingCaptureTarget(event),
        context: () => readRoutePanelsOpen(router),
      },
    ),
    // A focused desktop browser forwards the keys; its renderer focus is stale.
    registerMenuAction("workspace.focusNext", () => moveWorkspaceFocus(1, "panel")),
    registerMenuAction("workspace.focusPrevious", () => moveWorkspaceFocus(-1, "panel")),
  ];
  return () => {
    for (const dispose of disposers) dispose();
  };
}

// Escape leaves the pull requests page when no scope (a selection, a dialog,
// a drag) claimed it, so it observes after every other scope.
function registerPullRequestsEscapeCommand(router: AnyRouter): () => void {
  return registerCommands(
    {},
    {
      observe: (event, consumed) => {
        if (consumed || event.repeat || event.isComposing || event.key !== "Escape") return;
        if (router.state.location.pathname !== "/pull-requests") return;
        event.preventDefault();
        const activeElement = document.activeElement;
        if (activeElement instanceof HTMLElement) activeElement.blur();
        if (router.state.location.state.__TSR_index !== 0) {
          navigateHistory("back");
          return;
        }
        void router.navigate({ to: "/" });
      },
    },
  );
}

const MODIFIER_KEYS = new Set(["Alt", "Control", "Meta", "Shift"]);

// A held key undoes once. Module state: undoing an archive navigates, and the
// hold must survive whatever that re-renders.
let heldUndoKey: string | null = null;

// Undoes the thread actions in the sidebar's notice. Settings and Usage own
// mod+z while open. Captured so mod+z reaches it before the composer's own
// undo handler consumes the key.
function registerThreadUndoCommands(
  router: AnyRouter,
  readSidebarVisible: () => boolean,
): () => void {
  const threadSidebarShown = () => !isAppModalPage(router.state.location.pathname);
  const unregister = registerCommands(
    {},
    {
      capture: true,
      when: threadSidebarShown,
      onKeyDown: (event) => {
        // Cancel a held key's repeats so they cannot fall through to the
        // editor's own undo, even after the last notice is gone.
        if (event.repeat) {
          if (event.code !== heldUndoKey) return false;
          event.preventDefault();
          event.stopPropagation();
          return true;
        }
        // A modifier tapped mid-hold leaves the held key repeating.
        if (!MODIFIER_KEYS.has(event.key)) heldUndoKey = null;
        const command = resolveShortcutCommand(
          event,
          appAtomRegistry.get(primaryServerKeybindingsAtom),
          {
            matchCommand: (candidate) => candidate === "thread.undo",
            readContext: () => ({
              terminalFocus: isTerminalFocused(),
              previewFocus: isPreviewFocused(),
              ...readRoutePanelsOpen(router),
              // A collapsed sidebar hides the notice, so text fields keep their own undo.
              editableFocus:
                isEditableFocused(event.target) &&
                !(readSidebarVisible() && threadUndoClaimsShortcut()),
              modelPickerOpen: isModelPickerOpen(),
            }),
          },
        );
        if (command !== "thread.undo") {
          if (!MODIFIER_KEYS.has(event.key)) releaseThreadUndoShortcut();
          return false;
        }
        if (isCommandPaletteOpen() || isModelPickerOpen()) return false;
        if (!undoLatestThreadAction()) return false;
        heldUndoKey = event.code;
        event.preventDefault();
        event.stopPropagation();
        return true;
      },
    },
  );
  // Pastes from a menu, dictation and drops edit text without a keypress.
  const onInput = () => {
    if (threadSidebarShown()) releaseThreadUndoShortcut();
  };
  window.addEventListener("input", onInput, true);
  return () => {
    unregister();
    window.removeEventListener("input", onInput, true);
  };
}

/** Keyboard and menu commands that live as long as the app shell. */
function registerAppShellCommands(router: AnyRouter, shellElement: Element): () => void {
  // The provider mirrors the visibility it renders onto its wrapper, so the
  // committed state is readable when a key arrives.
  const readSidebarVisible = () =>
    shellElement.closest('[data-slot="sidebar-wrapper"]')?.getAttribute("data-sidebar-state") ===
    "expanded";
  const disposers = [
    registerThreadUndoCommands(router, readSidebarVisible),
    registerNavigationHistoryCommands(router),
    registerWorkspaceFocusCommands(router),
    registerPullRequestsEscapeCommand(router),
    registerMenuAction("open-settings", () => {
      if (!/^\/settings(\/|$)/.test(router.state.location.pathname))
        void router.navigate({ to: "/settings" });
    }),
  ];
  return () => {
    for (const dispose of disposers) dispose();
  };
}

function SidebarControl({
  hidden,
  showSidebar,
}: {
  readonly hidden: boolean;
  readonly showSidebar: boolean;
}) {
  const gt = useGT();
  const router = useRouter();
  const usagePageOpen = useLocation({ select: (location) => location.pathname === "/usage" });
  // Wrapped fills the window under the dialogs, where this control would sit on top of it.
  const wrappedOpen = useLocation({ select: (location) => location.pathname === "/wrapped" });
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const { toggleSidebar } = useSidebar();
  const mobileSidebarSheetMounted = useMobileSidebarSheetMounted();
  const isSidebarVisible = useSidebarVisibility();
  const environmentIdentificationMode = useEnvironmentIdentificationMode();
  const stageBackdropVariant = useSidebarStageBackdropVariant(environmentIdentificationMode);
  const shortcutLabel = shortcutLabelForCommand(keybindings, "sidebar.toggle", {
    context: { usagePageOpen },
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window keydown listener that toggles the sidebar on its shortcut
  useEffect(() => {
    // A hidden sidebar would still save the toggle, so the shortcut does nothing without one.
    if (!showSidebar) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (
        event.target instanceof HTMLElement &&
        event.target.closest("[data-keybinding-capture]")
      ) {
        return;
      }
      if (
        isRichTextBoldShortcut(event, window.getSelection()) &&
        event.target instanceof HTMLElement &&
        event.target.closest('[data-composer-rich-text="true"]')
      ) {
        // The rich-text composer claims Mod+B only to bold selected text;
        // the toggle stays available everywhere else.
        return;
      }
      if (
        !isSidebarToggleShortcut(event, keybindings, {
          readContext: () => ({
            terminalFocus: isTerminalFocused(),
            previewFocus: isPreviewFocused(),
            ...readRoutePanelsOpen(router),
            usagePageOpen,
          }),
        })
      )
        return;

      event.preventDefault();
      event.stopPropagation();
      toggleSidebar();
    };

    window.addEventListener("keydown", onKeyDown, true);
    const unsubscribe = window.desktopBridge?.onMenuAction((action) => {
      if (action === "sidebar.toggle") toggleSidebar();
    });
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      unsubscribe?.();
    };
  }, [keybindings, router, showSidebar, toggleSidebar, usagePageOpen]);

  // The control lives as long as the shell, so it carries the shell's commands. Created
  // once so re-renders never re-register them.
  const [appShellCommandsRef] = useState(
    () => (node: HTMLDivElement | null) =>
      node === null ? undefined : registerAppShellCommands(router, node),
  );

  return (
    <div
      ref={appShellCommandsRef}
      className={cn(
        "pointer-events-none fixed left-[var(--workspace-controls-left)] top-[var(--workspace-controls-top)] z-50 flex h-[var(--workspace-topbar-height)] items-center",
        (hidden || mobileSidebarSheetMounted || wrappedOpen) && "hidden",
      )}
      data-sidebar-control=""
    >
      {showSidebar ? (
        <SharedTooltipTrigger
          render={
            <SidebarTrigger
              variant={isSidebarVisible && stageBackdropVariant ? "media-navigation" : "ghost"}
              className={cn(
                "pointer-events-auto",
                isSidebarVisible && stageBackdropVariant && "relative top-auto translate-y-0",
              )}
              aria-label={gt`Toggle main sidebar`}
            />
          }
          label={
            shortcutLabel
              ? gt`Toggle main sidebar (${{ shortcut: shortcutLabel }})`
              : gt`Toggle main sidebar`
          }
          side="bottom"
        />
      ) : null}
    </div>
  );
}

function ProjectProjectionRetention() {
  useProjects();
  return null;
}

export function AppSidebarLayout({
  children,
  showSidebar = true,
}: {
  children: ReactNode;
  showSidebar?: boolean;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const location = useLocation();
  const pathname = location.pathname;
  const isOnWorkspace = isWorkspacePath(pathname);
  const [previousWorkspaceKey, setPreviousWorkspaceKey] = useState<string | null>(
    DEFAULT_WORKSPACE_KEY,
  );
  const search = location.search as Record<string, unknown>;
  const nextWorkspaceKey = resolveRetainedWorkspaceKey({
    pathname,
    workspaceSearch: search.workspace,
    previousWorkspaceKey,
  });
  if (nextWorkspaceKey !== previousWorkspaceKey) setPreviousWorkspaceKey(nextWorkspaceKey);
  const retainedWorkspaceKey = nextWorkspaceKey ?? DEFAULT_WORKSPACE_KEY;
  const threadTarget = useParams({
    strict: false,
    // Route params can lag the location while the router commits a navigation.
    select: (params) => resolveThreadRouteTarget(params, pathname),
  });
  const wrappedOpen = pathname === "/wrapped" || pathname === "/wrapped/";
  const appModalOpen = isAppModalPage(pathname);
  const fullOverlayOpen = appModalOpen || wrappedOpen;
  const sidebarUtilityOpen = isSidebarUtilityPage(pathname) && !wrappedOpen;
  const showWorkspace =
    isOnWorkspace ||
    fullOverlayOpen ||
    sidebarUtilityOpen ||
    threadTarget !== null ||
    pathname === "/";
  const isUtility = fullOverlayOpen || sidebarUtilityOpen;
  const closeUtility = () =>
    void navigate({ to: "/workspace", search: { workspace: retainedWorkspaceKey } });
  const [sidebarState, setSidebarState] = useState({ pathname, open: false });
  const sidebarOpen = sidebarState.pathname === pathname && sidebarState.open;
  const setSidebarOpen = (open: boolean) => setSidebarState({ pathname, open });
  const handledRouteRef = useRef<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- routes incoming links into the retained pane workspace before paint
  useLayoutEffect(() => {
    if (!showSidebar || (pathname !== "/" && !threadTarget)) {
      handledRouteRef.current = null;
      return;
    }
    if (new URLSearchParams(location.searchStr).has("prompt")) return;
    const routeKey = `${location.state.__TSR_key}:${location.href}`;
    if (handledRouteRef.current === routeKey) return;
    handledRouteRef.current = routeKey;
    if (pathname === "/") {
      void navigate({
        to: "/workspace",
        search: { workspace: retainedWorkspaceKey },
        replace: true,
      });
      return;
    }
    if (!threadTarget) return;
    const store = useWorkspacePaneStore.getState();
    if (threadTarget.kind === "server") {
      if (!focusThreadInOtherWindow(threadTarget.threadRef, retainedWorkspaceKey)) {
        store.assignThread(retainedWorkspaceKey, threadTarget.threadRef);
      }
    } else {
      store.assignDraft(retainedWorkspaceKey, threadTarget.draftId);
    }
    void navigate({
      to: "/workspace",
      search: { ...location.search, workspace: retainedWorkspaceKey },
      replace: true,
    });
  }, [threadTarget, retainedWorkspaceKey, navigate, location, pathname, showSidebar]);
  const { isMacosDesktop, isWindowFullscreen } = useDesktopFullscreen();
  const [sidebarRouteReveal] = useState<SidebarRouteReveal>(() => ({
    observedKey: null,
    pendingKey: null,
  }));
  const { active: panelAnimationsActive, durationMs: panelAnimationDurationMs } =
    usePanelAnimationSettings();
  // The rendered route, not the location: a navigation moves the location one commit before
  // its route renders, and suppressing from there rendered the outgoing thread once more.
  const renderedPathname = useMatches({ select: (matches) => matches.at(-1)?.pathname ?? "" });
  const panelAnimationsSuppressed = usePanelNavigationSuppression(
    renderedPathname,
    panelAnimationsActive,
  );
  const routePanelAnimationsActive = panelAnimationsActive && !panelAnimationsSuppressed;
  const [sidebarWidth, setSidebarWidth] = useState(readInitialThreadSidebarWidth);
  // A clamped drag may not change width, so viewport changes need a separate subscription.
  const viewportWidth = useSyncExternalStore(subscribeToViewportWidth, readViewportWidth);
  const [brandWidth, setBrandWidth] = useState(0);
  const interfaceFontSize = useClientSettings((settings) => settings.fontSizeInterface);
  const sidebarMinimumWidth = resolveThreadSidebarMinimumWidth(brandWidth, interfaceFontSize);
  const sidebarMaximumWidth = resolveThreadSidebarMaximumWidth(viewportWidth, sidebarMinimumWidth);
  const resetSidebarWidth = () => {
    try {
      removeLocalStorageItem(THREAD_SIDEBAR_WIDTH_STORAGE_KEY);
    } catch (error) {
      console.error("Could not clear persisted thread sidebar width.", error);
    }
    setSidebarWidth(resolveInitialThreadSidebarWidth(null));
  };
  const windowControlsInsetStyle = (
    isMacosDesktop && !isWindowFullscreen
      ? { "--workspace-controls-left": MACOS_TRAFFIC_LIGHTS_LEFT_INSET }
      : {}
  ) as CSSProperties;
  const sidebarProviderStyle = {
    "--sidebar-width": `${clampThreadSidebarWidth(sidebarWidth, sidebarMinimumWidth, sidebarMaximumWidth)}px`,
    "--panel-animation-duration": `${panelAnimationDurationMs}ms`,
    ...windowControlsInsetStyle,
  } as CSSProperties;
  const threadsLabel = gt`Threads`;
  const sidebarArea = workspaceAreaProps("sidebar", 0, threadsLabel);
  const threadSidebar = <ThreadSidebar routeReveal={sidebarRouteReveal} />;

  return (
    <PanelAnimationSuppressionProvider value={panelAnimationsSuppressed}>
      <SidebarProvider
        open={sidebarOpen}
        onOpenChange={setSidebarOpen}
        className="h-dvh! min-h-0!"
        data-panel-animations={routePanelAnimationsActive ? "true" : "false"}
        data-window-fullscreen={isWindowFullscreen ? "" : undefined}
        style={sidebarProviderStyle}
      >
        {showSidebar ? (
          <>
            <SidebarBrandWidthProbe isElectron={isElectron} onWidthChange={setBrandWidth} />
            <Sidebar
              overlay
              side="left"
              collapsible="offcanvas"
              data-app-sidebar=""
              {...sidebarArea}
              role="navigation"
              aria-label={threadsLabel}
              resizable={{
                collapseOnResize: true,
                maxWidth: sidebarMaximumWidth,
                minWidth: sidebarMinimumWidth,
                shouldAcceptWidth: ({ currentWidth, nextWidth }) =>
                  nextWidth <= currentWidth ||
                  viewportWidth - nextWidth >= THREAD_MAIN_CONTENT_MIN_WIDTH,
                storageKey: THREAD_SIDEBAR_WIDTH_STORAGE_KEY,
                onResize: setSidebarWidth,
              }}
              // The narrow-window sidebar is a sheet, portaled outside the provider's styles.
              style={sidebarProviderStyle}
            >
              {threadSidebar}
              <SidebarRail onDoubleClick={resetSidebarWidth} />
            </Sidebar>
            <div
              hidden={!showWorkspace}
              className={showWorkspace ? "flex min-h-0 min-w-0 flex-1" : "hidden"}
            >
              {/* Settings, Usage, and Wrapped overlay the panes; their composer menus must not stay open above. */}
              <HiddenThreadContext value={fullOverlayOpen}>
                <ProjectPaneWorkspace
                  workspaceKey={retainedWorkspaceKey}
                  active={showWorkspace && !isUtility}
                />
              </HiddenThreadContext>
            </div>
            {threadTarget?.kind === "server" ? (
              <ThreadLinkPrompt threadRef={threadTarget.threadRef} />
            ) : null}
            {fullOverlayOpen ? children : null}
            {sidebarUtilityOpen ? (
              <Sheet
                open
                onOpenChange={(open) => {
                  if (!open) closeUtility();
                }}
              >
                <SheetPopup size="wide" side="right">
                  <SheetTitle className="sr-only">
                    {pathname === "/issues" ? gt`Issues` : gt`Pull requests`}
                  </SheetTitle>
                  <div className="flex min-h-0 min-w-0 flex-1">{children}</div>
                </SheetPopup>
              </Sheet>
            ) : null}
            {!isUtility && !threadTarget && !isOnWorkspace && pathname !== "/" ? children : null}
            <ProjectProjectionRetention />
          </>
        ) : (
          children
        )}
        <RecentThreadSwitcher />
        <SidebarControl
          showSidebar={showSidebar}
          hidden={
            sidebarOpen || isUtility || (isOnWorkspace && isMacosDesktop && isWindowFullscreen)
          }
        />
        <GlobalVoiceInputIndicator hidden={fullOverlayOpen || !showSidebar} />
        {isElectron ? <HistorySwipeNavigation /> : null}
      </SidebarProvider>
    </PanelAnimationSuppressionProvider>
  );
}
