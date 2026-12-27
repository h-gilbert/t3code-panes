"use client";

import { useServerConfigs } from "~/state/entities";
import { serverEnvironment } from "~/state/server";

import {
  ManagedProfileBrowserHosts,
  useHasManagedDesktopProfiles,
} from "./ManagedProfileBrowserHosts";
import { RemoteBrowserHosts } from "./RemoteBrowserHosts";

import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import { AuthPreviewOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { DesktopPreviewBridge, DesktopPreviewOpenLinkEvent } from "@t3tools/contracts/ipc";
import { FILL_PREVIEW_VIEWPORT } from "@t3tools/contracts/preview";
import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { type ComponentProps, useState, useEffect, useEffectEvent, useRef } from "react";

import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";

import { delegatesStreamedTabs, isBrowserCaptureHost, isElectron } from "~/env";
import { useClientSettingsHydrated } from "~/hooks/useSettings";
import { useDesktopHostedPreviewSessions } from "~/components/preview/usePreviewSession";
import {
  readActivePreviewSessions,
  type ThreadPreviewState,
  useActivePreviewSessions,
} from "~/previewStateStore";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { previewEnvironment } from "~/state/preview";
import { readPreviewTunnelUrl } from "~/state/previewTunnel";
import { useEnvironmentScope } from "~/state/session";

import { createBrowserFrameActivity, holdFramesForTurn } from "./agentFrameRequests";
import { readPreviewAnnotationTheme } from "./annotationTheme";
import { useBrowserDefaults } from "./browserDefaults";
import { useBrowserPointerStore } from "./browserPointerStore";
import { HostedBrowserWebview } from "./HostedBrowserWebview";
import { openUrlInPreview } from "./openFileInPreview";
import { rendersServerTabNatively } from "./previewRuntime";
import { previewRuntimeTabId } from "./previewRuntimeTabId";

/** Every session this window renders as a hosted webview, in a fixed (non-display) order. */
function hostedBrowserSessions(
  previewByThreadKey: Record<string, ThreadPreviewState>,
  primaryEnvironmentId: EnvironmentId | null,
) {
  const activeSessions = Object.entries(previewByThreadKey).flatMap(([threadKey, previewState]) => {
    const threadRef = parseScopedThreadKey(threadKey);
    return threadRef
      ? Object.values(previewState.sessions)
          .filter(
            (snapshot) =>
              (snapshot.runtime !== "server" && !isBrowserCaptureHost) ||
              rendersServerTabNatively(
                threadRef.environmentId,
                primaryEnvironmentId,
                snapshot,
                appAtomRegistry.get(serverEnvironment.settingsValueAtom(threadRef.environmentId))
                  ?.browserHostEnvironmentId,
              ),
          )
          .map((snapshot) => ({
            threadRef,
            snapshot,
            runtimeTabId: previewRuntimeTabId(threadRef, previewState.serverEpoch, snapshot.tabId),
            pictureInPicture:
              previewState.desktopByTabId[snapshot.tabId]?.pictureInPicture ?? false,
            zoomFactor: previewState.desktopByTabId[snapshot.tabId]?.zoomFactor ?? 1,
          }))
      : [];
  });
  // Electron destroys a moved webview's guest, so the render order must not follow the server's
  // updatedAt order. Any fixed order works; this one is not a display order.
  return activeSessions.toSorted((left, right) =>
    left.runtimeTabId < right.runtimeTabId ? -1 : left.runtimeTabId > right.runtimeTabId ? 1 : 0,
  );
}

function isStylesheetNode(node: Node | null): boolean {
  return (
    node instanceof HTMLStyleElement ||
    (node instanceof HTMLLinkElement && node.relList.contains("stylesheet"))
  );
}

// The head also holds the title, which changes with every thread status and carries no theme.
function changesStylesheets({ target, addedNodes, removedNodes }: MutationRecord): boolean {
  return (
    isStylesheetNode(target) ||
    isStylesheetNode(target.parentNode) ||
    [...addedNodes, ...removedNodes].some(isStylesheetNode)
  );
}

function startAnnotationThemeSync(preview: DesktopPreviewBridge): () => void {
  let lastSerializedTheme = "";
  let frameId: number | null = null;
  const syncTheme = () => {
    frameId = null;
    const theme = readPreviewAnnotationTheme();
    const serializedTheme = JSON.stringify(theme);
    if (serializedTheme === lastSerializedTheme) return;
    lastSerializedTheme = serializedTheme;
    void preview.setAnnotationTheme(theme).catch(() => {
      lastSerializedTheme = "";
    });
  };
  const scheduleSync = () => {
    frameId ??= window.requestAnimationFrame(syncTheme);
  };
  // App services start before the first paint, when the theme styles may not be applied yet.
  scheduleSync();
  const observer = new MutationObserver(scheduleSync);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "style"],
  });
  const headObserver = new MutationObserver((records) => {
    if (records.some(changesStylesheets)) scheduleSync();
  });
  headObserver.observe(document.head, {
    childList: true,
    subtree: true,
    characterData: true,
  });
  return () => {
    if (frameId !== null) window.cancelAnimationFrame(frameId);
    observer.disconnect();
    headObserver.disconnect();
  };
}

function openLinkInPreview({ tabId, url, background }: DesktopPreviewOpenLinkEvent): void {
  const source = hostedBrowserSessions(
    readActivePreviewSessions(),
    appAtomRegistry.get(primaryEnvironmentIdAtom),
  ).find((session) => session.runtimeTabId === tabId);
  if (!source) return;
  void openUrlInPreview({
    threadRef: source.threadRef,
    url,
    openPreview: (input) => runAtomCommand(appAtomRegistry, previewEnvironment.open, input),
    profileId: source.snapshot.profileId,
    background,
  });
}

/** Minimal listeners for the hidden capture host window: links and loopback tunnels only. */
export function startCaptureHostBrowserListeners(): () => void {
  const preview = window.desktopBridge?.preview;
  if (!preview) return () => {};
  const disposers = [
    preview.onOpenLink(openLinkInPreview),
    preview.onTunnelAccessRequest(({ requestId, environmentId }) => {
      void readPreviewTunnelUrl(environmentId).then((url) =>
        preview.resolveTunnelAccess(requestId, url),
      );
    }),
  ];
  return () => {
    for (const dispose of disposers) dispose();
  };
}

/** App-lifetime listeners for the desktop preview bridge: annotation theme, agent pointer, links. */
export function startElectronBrowserHost(): () => void {
  const preview = window.desktopBridge?.preview;
  if (!preview) return () => {};
  const disposers = [
    startAnnotationThemeSync(preview),
    preview.onPointerEvent((event) => {
      useBrowserPointerStore.getState().apply(event);
    }),
    startCaptureHostBrowserListeners(),
  ];
  return () => {
    for (const dispose of disposers) dispose();
  };
}

function BrowserCaptureHostDemand({
  primaryEnvironmentId,
  previewByThreadKey,
}: {
  readonly primaryEnvironmentId: EnvironmentId | null;
  readonly previewByThreadKey: Record<string, ThreadPreviewState>;
}) {
  const configs = useServerConfigs();
  const hasManagedDesktopProfiles = useHasManagedDesktopProfiles(primaryEnvironmentId);
  const lastSyncRef = useRef<{ ensure: boolean; keepAlive: boolean } | null>(null);
  const needsRemoteHost =
    primaryEnvironmentId !== null &&
    (hasManagedDesktopProfiles ||
      [...configs].some(
        ([id, config]) =>
          id !== primaryEnvironmentId &&
          config.settings.browserHostEnvironmentId === primaryEnvironmentId,
      ));
  const needsLocalServerTab =
    primaryEnvironmentId !== null &&
    Object.entries(previewByThreadKey).some(([threadKey, previewState]) => {
      const threadRef = parseScopedThreadKey(threadKey);
      if (!threadRef) return false;
      const hostEnvironmentId =
        configs.get(threadRef.environmentId)?.settings.browserHostEnvironmentId ??
        threadRef.environmentId;
      if (hostEnvironmentId !== primaryEnvironmentId) return false;
      return Object.values(previewState.sessions).some(
        (snapshot) => snapshot.runtime === "server" && !snapshot.headless,
      );
    });
  const ensure = needsRemoteHost || needsLocalServerTab;
  const keepAlive = needsRemoteHost;
  const ready = primaryEnvironmentId !== null && configs.size > 0;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- wakes or releases the lazy desktop browser capture host via IPC
  useEffect(() => {
    if (!ready) return;
    const syncCaptureHost = window.desktopBridge?.preview?.syncCaptureHost;
    if (!syncCaptureHost) return;
    const previous = lastSyncRef.current;
    if (previous === null && !ensure && !keepAlive) return;
    if (previous?.ensure === ensure && previous.keepAlive === keepAlive) return;
    lastSyncRef.current = { ensure, keepAlive };
    void syncCaptureHost({ ensure, keepAlive }).catch(() => {
      lastSyncRef.current = null;
    });
  }, [ensure, keepAlive, ready]);

  return null;
}

export function ElectronBrowserHost() {
  useServerConfigs();
  const previewByThreadKey = useActivePreviewSessions();
  const primaryEnvironmentId = useAtomValue(primaryEnvironmentIdAtom);
  useDesktopHostedPreviewSessions(primaryEnvironmentId);
  const sessions = hostedBrowserSessions(previewByThreadKey, primaryEnvironmentId);
  const [frameActivity] = useState(createBrowserFrameActivity);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases native capture leases when their hosted tabs disappear
  useEffect(() => {
    frameActivity.retain(new Set(sessions.map((session) => session.runtimeTabId)));
  }, [frameActivity, sessions]);
  const onFrameRequest = useEffectEvent((tabId: string, active?: boolean) => {
    const source = sessions.find((session) => session.runtimeTabId === tabId);
    if (active !== undefined) frameActivity.set(tabId, active && source !== undefined);
    else if (source) holdFramesForTurn(tabId, source.threadRef);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to native capture requests and releases frame leases on unmount
  useEffect(() => {
    const unsubscribe = window.desktopBridge?.preview?.onFrameRequest?.(onFrameRequest);
    return () => {
      unsubscribe?.();
      frameActivity.dispose();
    };
  }, [frameActivity]);

  if (!isElectron) return null;
  return (
    <div className="contents" data-electron-browser-host>
      {delegatesStreamedTabs ? (
        <BrowserCaptureHostDemand
          primaryEnvironmentId={primaryEnvironmentId}
          previewByThreadKey={previewByThreadKey}
        />
      ) : (
        <>
          <RemoteBrowserHosts />
          <ManagedProfileBrowserHosts />
        </>
      )}
      {sessions.map(({ threadRef, snapshot, runtimeTabId, pictureInPicture, zoomFactor }) => {
        const url = snapshot.navStatus._tag === "Idle" ? null : snapshot.navStatus.url;
        return (
          <AuthorizedBrowserWebview
            key={runtimeTabId}
            threadRef={threadRef}
            tabId={snapshot.tabId}
            runtimeTabId={runtimeTabId}
            browserScope={snapshot.browserScope}
            initialUrl={url}
            viewport={snapshot.viewport ?? FILL_PREVIEW_VIEWPORT}
            pictureInPicture={pictureInPicture}
            profileId={snapshot.profileId}
            zoomFactor={zoomFactor}
            serverDriven={snapshot.runtime === "server"}
            {...(snapshot.runtime === "server"
              ? {
                  serverRendering: {
                    colorScheme: snapshot.colorScheme ?? "system",
                    zoomFactor: snapshot.zoomFactor ?? 1,
                  },
                }
              : {})}
          />
        );
      })}
    </div>
  );
}

function AuthorizedBrowserWebview(props: ComponentProps<typeof HostedBrowserWebview>) {
  const canOperatePreview = useEnvironmentScope(
    props.threadRef.environmentId,
    AuthPreviewOperateScope,
  );
  const profileId = useTabProfileId(props.profileId);
  return canOperatePreview ? <HostedBrowserWebview {...props} profileId={profileId} /> : null;
}

// Latch after hydration: Electron fixes the partition when the guest attaches.
function useTabProfileId(profileId: string | undefined): string | undefined {
  const hydrated = useClientSettingsHydrated();
  const defaultProfileId = useBrowserDefaults().profileId;
  const [fallback, setFallback] = useState<string | undefined>(undefined);
  if (profileId === undefined && hydrated && fallback === undefined) {
    setFallback(defaultProfileId);
  }
  return profileId ?? fallback;
}
