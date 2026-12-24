import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { AuthAccessReadScope, AuthPreviewOperateScope } from "@t3tools/contracts/auth";
import type { DesktopPreviewColorScheme } from "@t3tools/contracts/ipc";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  ORCHESTRATION_PROTOCOL_QUERY_PARAM,
  ORCHESTRATION_PROTOCOL_VERSION,
} from "@t3tools/contracts/environment";
import type { PreviewSessionSnapshot } from "@t3tools/contracts/preview";
import type { ProfileId, ProfileSummary } from "@t3tools/contracts/profiles";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS, WsRpcGroup } from "@t3tools/contracts/rpc";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Socket from "effect/socket/Socket";
import { useEffect, useEffectEvent, useRef, useState } from "react";

class ManagedProfileBrowserHostError extends Schema.TaggedError<ManagedProfileBrowserHostError>()(
  "ManagedProfileBrowserHostError",
  {
    stage: Schema.String,
    cause: Schema.Defect(),
  },
) {}

import { previewBridge } from "~/components/preview/previewBridge";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useServerConfigs } from "~/state/entities";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { profilesEnvironment } from "~/state/profiles";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScope } from "~/state/session";

import { acquireDesktopTab, type AcquiredDesktopTab, withDesktopTab } from "./desktopTabLifetime";
import { usePreviewWebviewConfig } from "./previewWebviewConfigState";

interface ElectronWebview extends HTMLElement {
  src: string;
  partition: string;
  preload?: string;
  webpreferences?: string;
  getWebContentsId: () => number;
}

interface ManagedProfileHostedTab {
  readonly key: string;
  readonly runtimeTabId: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: string;
  readonly tabId: string;
  readonly profileId: string | undefined;
  readonly browserScope: string | undefined;
  readonly initialUrl: string;
  readonly colorScheme: DesktopPreviewColorScheme | undefined;
  readonly zoomFactor: number | undefined;
  readonly width: number;
  readonly height: number;
}

export function buildManagedProfileRpcSocketUrl(httpBaseUrl: string, ticket: string): string {
  const url = new URL("/ws", httpBaseUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("wsTicket", ticket);
  url.searchParams.set(ORCHESTRATION_PROTOCOL_QUERY_PARAM, String(ORCHESTRATION_PROTOCOL_VERSION));
  return url.href;
}

async function fetchLoopbackRpcTicket(httpBaseUrl: string, accessToken: string): Promise<string> {
  const response = await fetch(new URL("/api/auth/websocket-ticket/rpc", httpBaseUrl), {
    method: "POST",
    credentials: "omit",
    headers: {
      authorization: `Bearer ${accessToken}`,
    },
  });
  if (!response.ok) {
    throw new Error(`Failed to mint profile WebSocket ticket (${response.status}).`);
  }
  const body = (await response.json()) as { readonly ticket?: unknown };
  if (typeof body.ticket !== "string" || body.ticket.length === 0) {
    throw new Error("Profile WebSocket ticket response was empty.");
  }
  return body.ticket;
}

export function snapshotToManagedTab(
  environmentId: EnvironmentId,
  serverEpoch: string,
  snapshot: PreviewSessionSnapshot,
): ManagedProfileHostedTab | null {
  if (snapshot.runtime !== "server" || snapshot.headless) return null;
  const initialUrl = snapshot.navStatus._tag === "Idle" ? "about:blank" : snapshot.navStatus.url;
  const width =
    snapshot.viewport && "width" in snapshot.viewport && typeof snapshot.viewport.width === "number"
      ? snapshot.viewport.width
      : 1280;
  const height =
    snapshot.viewport &&
    "height" in snapshot.viewport &&
    typeof snapshot.viewport.height === "number"
      ? snapshot.viewport.height
      : 800;
  return {
    key: `${snapshot.threadId}:${snapshot.tabId}`,
    runtimeTabId: JSON.stringify([environmentId, snapshot.threadId, serverEpoch, snapshot.tabId]),
    environmentId,
    threadId: snapshot.threadId,
    tabId: snapshot.tabId,
    profileId: snapshot.profileId,
    browserScope: snapshot.browserScope,
    initialUrl,
    colorScheme: snapshot.colorScheme,
    zoomFactor: snapshot.zoomFactor,
    width,
    height,
  };
}

function isRunningDesktopIsolatedProfile(
  profile: ProfileSummary,
): profile is ProfileSummary & { readonly environmentId: EnvironmentId } {
  return (
    profile.status === "running" &&
    profile.config.browserMode === "desktop-isolated" &&
    profile.environmentId !== null
  );
}

/** Returns whether any managed child profile on `primaryEnvironmentId` needs the capture host alive. */
export function useHasManagedDesktopProfiles(primaryEnvironmentId: EnvironmentId | null): boolean {
  const canRead = useEnvironmentScope(primaryEnvironmentId, AuthAccessReadScope);
  const canOperate = useEnvironmentScope(primaryEnvironmentId, AuthPreviewOperateScope);
  const query = useEnvironmentQuery(
    primaryEnvironmentId !== null && canRead && canOperate
      ? profilesEnvironment.list({ environmentId: primaryEnvironmentId, input: {} })
      : null,
  );
  const profiles = query.data?.profiles ?? [];
  return profiles.some(isRunningDesktopIsolatedProfile);
}

/**
 * Connects Jeff's hidden DesktopBrowserCaptureHost directly to running `desktop-isolated` child
 * profiles using scoped loopback sessions. Tabs stay strictly inside the capture host and use
 * each profile's own `environmentId` Electron partition and credential vault.
 */
export function ManagedProfileBrowserHosts() {
  const primaryEnvironmentId = useAtomValue(primaryEnvironmentIdAtom);
  const serverConfigs = useServerConfigs();
  const canRead = useEnvironmentScope(primaryEnvironmentId, AuthAccessReadScope);
  const canOperate = useEnvironmentScope(primaryEnvironmentId, AuthPreviewOperateScope);
  const query = useEnvironmentQuery(
    primaryEnvironmentId !== null && canRead && canOperate
      ? profilesEnvironment.list({ environmentId: primaryEnvironmentId, input: {} })
      : null,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- periodically refreshes running managed profiles so newly started profiles attach to the capture host
  useEffect(() => {
    if (primaryEnvironmentId === null || !canRead || !canOperate) return;
    const interval = window.setInterval(() => {
      query.refresh();
    }, 15_000);
    return () => window.clearInterval(interval);
  }, [canOperate, canRead, primaryEnvironmentId, query]);

  if (primaryEnvironmentId === null || !previewBridge?.connectRemoteHost) return null;
  const activeProfiles = (query.data?.profiles ?? []).filter(isRunningDesktopIsolatedProfile);

  return (
    <>
      {activeProfiles.map((profile) => {
        const connectedConfig = serverConfigs.get(profile.environmentId);
        const handledByRemoteBrowserHosts =
          profile.environmentId !== primaryEnvironmentId &&
          connectedConfig?.settings.browserHostEnvironmentId === primaryEnvironmentId;
        return (
          <GuardedManagedProfileBrowserHostConnection
            key={profile.config.id}
            hostEnvironmentId={primaryEnvironmentId}
            profileId={profile.config.id}
            profileEnvironmentId={profile.environmentId}
            handledByRemoteBrowserHosts={handledByRemoteBrowserHosts}
          />
        );
      })}
    </>
  );
}

/**
 * Yields to `RemoteBrowserHosts` whenever the admin has also connected this profile in their own
 * workspace with preview-operate scope, preventing competing `previewDesktopHostConnect` leases.
 */
function GuardedManagedProfileBrowserHostConnection({
  hostEnvironmentId,
  profileId,
  profileEnvironmentId,
  handledByRemoteBrowserHosts,
}: {
  readonly hostEnvironmentId: EnvironmentId;
  readonly profileId: ProfileId;
  readonly profileEnvironmentId: EnvironmentId;
  readonly handledByRemoteBrowserHosts: boolean;
}) {
  const canOperateConnected = useEnvironmentScope(profileEnvironmentId, AuthPreviewOperateScope);
  if (handledByRemoteBrowserHosts && canOperateConnected) {
    return null;
  }
  return (
    <ManagedProfileBrowserHostConnection
      hostEnvironmentId={hostEnvironmentId}
      profileId={profileId}
      profileEnvironmentId={profileEnvironmentId}
    />
  );
}

function createManagedProfileBrowserHostProgram(input: {
  readonly hostEnvironmentId: EnvironmentId;
  readonly profileId: ProfileId;
  readonly profileEnvironmentId: EnvironmentId;
  readonly serverEpoch: string;
  readonly isDisposed: () => boolean;
  readonly applyTabsUpdate: (
    updater: (
      current: ReadonlyArray<ManagedProfileHostedTab>,
    ) => ReadonlyArray<ManagedProfileHostedTab>,
  ) => void;
}) {
  const {
    hostEnvironmentId,
    profileId,
    profileEnvironmentId,
    serverEpoch,
    isDisposed,
    applyTabsUpdate,
  } = input;
  const bridge = previewBridge!;
  return Effect.scoped(
    Effect.gen(function* () {
      const sessionResult = yield* Effect.tryPromise({
        try: () =>
          runAtomCommand(appAtomRegistry, profilesEnvironment.getBrowserHostSession, {
            environmentId: hostEnvironmentId,
            input: { id: profileId },
          }),
        catch: (cause) =>
          new ManagedProfileBrowserHostError({ stage: "browser-host-session", cause }),
      });
      if (sessionResult._tag !== "Success") {
        return yield* new ManagedProfileBrowserHostError({
          stage: "browser-host-session",
          cause: sessionResult.cause,
        });
      }
      const session = sessionResult.value;
      const ticket = yield* Effect.tryPromise({
        try: () => fetchLoopbackRpcTicket(session.httpBaseUrl, session.accessToken),
        catch: (cause) => new ManagedProfileBrowserHostError({ stage: "ws-ticket", cause }),
      });
      const wsUrl = buildManagedProfileRpcSocketUrl(session.httpBaseUrl, ticket);
      const protocolLayer = RpcClient.layerProtocolSocket().pipe(
        Layer.provide(Socket.layerWebSocket(wsUrl)),
        Layer.provide(Socket.layerWebSocketConstructorGlobal),
        Layer.provide(RpcSerialization.layerJson),
      );
      // Bind the socket protocol's scope to this `Effect.scoped` lifetime so the
      // WebSocket stays open for `hostStream` and `eventsStream` instead of closing
      // immediately after `RpcClient.make` returns.
      const protocolContext = yield* Layer.build(protocolLayer);
      const client = yield* RpcClient.make(WsRpcGroup).pipe(Effect.provide(protocolContext));

      const transferFailed = yield* Deferred.make<never, ManagedProfileBrowserHostError>();
      const runFork = Effect.runForkWith(yield* Effect.context<never>());
      let connected = false;
      const unsubscribeError = bridge.onRemoteHostError?.((failedEnvironmentId) => {
        if (failedEnvironmentId !== profileEnvironmentId || !connected) return;
        runFork(
          Deferred.fail(
            transferFailed,
            new ManagedProfileBrowserHostError({
              stage: "remote-host-transfer",
              cause: new Error("Browser host HTTP transfer failed."),
            }),
          ),
        );
      });
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          unsubscribeError?.();
          if (connected) {
            connected = false;
            void bridge.disconnectRemoteHost?.(profileEnvironmentId).catch(() => {});
          }
          if (!isDisposed()) {
            applyTabsUpdate(() => []);
          }
        }),
      );

      const hostStream = client[WS_METHODS.previewDesktopHostConnect]({
        hostEnvironmentId,
      }).pipe(
        Stream.runForEach((event) =>
          Effect.tryPromise({
            try: async () => {
              if (event.type === "connected") {
                connected = true;
                await bridge.connectRemoteHost!({
                  environmentId: profileEnvironmentId,
                  httpBaseUrl: session.httpBaseUrl,
                  lease: event.connectionId,
                });
              } else {
                await bridge.fetchRemoteHostCommand!({
                  environmentId: profileEnvironmentId,
                  commandId: event.commandId,
                });
              }
            },
            catch: (cause) => new ManagedProfileBrowserHostError({ stage: "host-command", cause }),
          }),
        ),
      );

      const eventsStream = client[WS_METHODS.subscribePreviewEvents]({}).pipe(
        Stream.runForEach((event) => {
          if (isDisposed()) return Effect.void;
          if (event.type === "closed") {
            const key = `${event.threadId}:${event.tabId}`;
            return Effect.sync(() => {
              applyTabsUpdate((current) => current.filter((tab) => tab.key !== key));
            });
          }
          return client[WS_METHODS.previewList]({ threadId: ThreadId.make(event.threadId) }).pipe(
            Effect.tap((listed) =>
              Effect.sync(() => {
                if (isDisposed()) return;
                const nextForThread = listed.sessions
                  .map((snapshot) =>
                    snapshotToManagedTab(profileEnvironmentId, serverEpoch, snapshot),
                  )
                  .filter((tab): tab is ManagedProfileHostedTab => tab !== null);
                applyTabsUpdate((current) => [
                  ...current.filter((tab) => tab.threadId !== event.threadId),
                  ...nextForThread,
                ]);
              }),
            ),
            Effect.ignore,
          );
        }),
      );

      yield* Effect.all([hostStream, eventsStream], { concurrency: "unbounded" }).pipe(
        Effect.raceFirst(Deferred.await(transferFailed)),
      );
    }),
  ).pipe(
    // oxlint-disable-next-line t3code/no-unbounded-retry -- maintains the managed profile's loopback host lease across restarts until unmount interrupts the fiber
    Effect.retry(Schedule.spaced("3 seconds")),
  );
}

function ManagedProfileBrowserHostConnection({
  hostEnvironmentId,
  profileId,
  profileEnvironmentId,
}: {
  readonly hostEnvironmentId: EnvironmentId;
  readonly profileId: ProfileId;
  readonly profileEnvironmentId: EnvironmentId;
}) {
  const [tabs, setTabs] = useState<ReadonlyArray<ManagedProfileHostedTab>>([]);

  const applyTabsUpdate = useEffectEvent(
    (
      updater: (
        current: ReadonlyArray<ManagedProfileHostedTab>,
      ) => ReadonlyArray<ManagedProfileHostedTab>,
    ) => {
      setTabs(updater);
    },
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- maintains the isolated loopback RPC host lease and preview event subscription for this managed profile
  useEffect(() => {
    const bridge = previewBridge;
    if (
      !bridge?.connectRemoteHost ||
      !bridge.fetchRemoteHostCommand ||
      !bridge.disconnectRemoteHost
    ) {
      return;
    }

    let disposed = false;
    const serverEpoch = `${Date.now()}`;
    const fiber = Effect.runFork(
      createManagedProfileBrowserHostProgram({
        hostEnvironmentId,
        profileId,
        profileEnvironmentId,
        serverEpoch,
        isDisposed: () => disposed,
        applyTabsUpdate,
      }),
    );
    return () => {
      disposed = true;
      void Effect.runPromise(Fiber.interrupt(fiber)).catch(() => {});
    };
  }, [hostEnvironmentId, profileEnvironmentId, profileId]);

  return (
    <>
      {tabs.map((tab) => (
        <ManagedProfileIsolatedWebview key={tab.runtimeTabId} tab={tab} />
      ))}
    </>
  );
}

function ManagedProfileIsolatedWebview({ tab }: { readonly tab: ManagedProfileHostedTab }) {
  // Always derive Electron partition & credentials strictly from `tab.environmentId` (never the host).
  const config = usePreviewWebviewConfig(tab.environmentId, tab.profileId, tab.browserScope);
  const [initialSrc] = useState(() => tab.initialUrl);
  const webviewRef = useRef<ElectronWebview | null>(null);
  const leaseRef = useRef<AcquiredDesktopTab | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- leases the isolated desktop tab in Electron main process for this managed profile
  useEffect(() => {
    const lease = acquireDesktopTab(tab.runtimeTabId, {
      environmentId: tab.environmentId,
      threadId: tab.threadId,
      tabId: tab.tabId,
    });
    leaseRef.current = lease;
    return () => {
      if (leaseRef.current === lease) leaseRef.current = null;
      lease.release();
    };
  }, [tab.environmentId, tab.runtimeTabId, tab.tabId, tab.threadId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the isolated webview guest with DesktopBrowserHost
  useEffect(() => {
    const webview = webviewRef.current;
    const bridge = previewBridge;
    if (!webview || !config || !bridge) return;
    let disposed = false;
    const register = () => {
      const lease = leaseRef.current;
      if (!lease) return;
      void lease.ready
        .then(async () => {
          if (disposed || webviewRef.current !== webview) return;
          const webContentsId = webview.getWebContentsId();
          if (Number.isInteger(webContentsId) && webContentsId > 0) {
            await bridge.registerWebview(tab.runtimeTabId, webContentsId);
            withDesktopTab(tab.runtimeTabId, () => bridge.setShown(tab.runtimeTabId, false));
            if (tab.colorScheme !== undefined) {
              withDesktopTab(tab.runtimeTabId, () =>
                bridge.setColorScheme(tab.runtimeTabId, tab.colorScheme!),
              );
            }
            if (tab.zoomFactor !== undefined) {
              withDesktopTab(tab.runtimeTabId, () =>
                bridge.setZoomFactor(tab.runtimeTabId, tab.zoomFactor!),
              );
            }
          }
        })
        .catch(() => {});
    };
    webview.addEventListener("did-attach", register);
    webview.addEventListener("dom-ready", register);
    register();
    return () => {
      disposed = true;
      webview.removeEventListener("did-attach", register);
      webview.removeEventListener("dom-ready", register);
    };
  }, [config, tab.colorScheme, tab.runtimeTabId, tab.zoomFactor]);

  if (!config) return null;

  return (
    <div
      style={{
        position: "fixed",
        left: 0,
        top: 0,
        width: tab.width,
        height: tab.height,
        zIndex: -1,
        pointerEvents: "none",
      }}
    >
      <webview
        ref={(node) => {
          webviewRef.current = node as ElectronWebview | null;
        }}
        {...({ allowpopups: "true" } as unknown as { readonly allowpopups?: boolean })}
        src={initialSrc}
        partition={config.partition}
        preload={config.preloadUrl ?? undefined}
        webpreferences={config.webPreferences}
        className="size-full"
      />
    </div>
  );
}
