import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { AnyRouter } from "@tanstack/react-router";
import { useSyncExternalStore } from "react";

import { revealThreadPopout, useThreadPopoutStore } from "./threadPopoutStore";
import {
  DEFAULT_WORKSPACE_KEY,
  isWorkspacePath,
  selectProjectWorkspaceLayout,
  useWorkspacePaneStore,
} from "./workspacePaneStore";
import { resolveRetainedWorkspaceKey } from "./workspaceRouteRetention";

const WORKSPACE_WINDOW_SYNC_CHANNEL = "t3code:workspace-window-sync:v1";
const WORKSPACE_WINDOW_LOCK_PREFIX = "t3code:workspace-window-alive:";

type WorkspaceWindowSyncMessage =
  | { readonly type: "hello"; readonly senderId: string }
  | {
      readonly type: "state";
      readonly senderId: string;
      readonly workspaceKey: string;
      readonly threadKeys: readonly string[];
      readonly lockHeld: boolean;
    }
  | { readonly type: "leave"; readonly senderId: string }
  | {
      readonly type: "focus-thread";
      readonly senderId: string;
      readonly targetId: string;
      readonly threadRef: ScopedThreadRef;
    };

interface PeerWindowState {
  readonly workspaceKey: string;
  readonly threadKeys: ReadonlySet<string>;
}

const EMPTY_THREAD_KEYS: ReadonlySet<string> = new Set();

interface ActiveSyncRuntime {
  readonly instanceId: string;
  readonly channel: BroadcastChannel | null;
  readonly getWorkspaceKey: () => string;
  readonly dispose: () => void;
}

const peersById = new Map<string, PeerWindowState>();
const lockWatchersByPeer = new Map<string, AbortController>();
const listeners = new Set<() => void>();
let otherWindowOpenThreadKeys: ReadonlySet<string> = EMPTY_THREAD_KEYS;
let activeRuntime: ActiveSyncRuntime | null = null;

function setsEqual(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  if (left.size !== right.size) return false;
  for (const key of left) {
    if (!right.has(key)) return false;
  }
  return true;
}

function recomputeOtherWindowOpenThreadKeys(): boolean {
  const next = new Set<string>();
  for (const peer of peersById.values()) {
    for (const key of peer.threadKeys) {
      next.add(key);
    }
  }
  if (setsEqual(otherWindowOpenThreadKeys, next)) return false;
  otherWindowOpenThreadKeys = next.size === 0 ? EMPTY_THREAD_KEYS : next;
  for (const listener of listeners) listener();
  return true;
}

function subscribeOtherWindowOpenThreadKeys(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getOtherWindowOpenThreadKeys(): ReadonlySet<string> {
  return otherWindowOpenThreadKeys;
}

export function useOtherWindowOpenThreadKeys(): ReadonlySet<string> {
  return useSyncExternalStore(
    subscribeOtherWindowOpenThreadKeys,
    getOtherWindowOpenThreadKeys,
    getOtherWindowOpenThreadKeys,
  );
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function isScopedThreadRef(value: unknown): value is ScopedThreadRef {
  return (
    typeof value === "object" &&
    value !== null &&
    "environmentId" in value &&
    "threadId" in value &&
    typeof (value as { environmentId: unknown }).environmentId === "string" &&
    typeof (value as { threadId: unknown }).threadId === "string"
  );
}

function parseSyncMessage(data: unknown): WorkspaceWindowSyncMessage | null {
  if (typeof data !== "object" || data === null || !("type" in data) || !("senderId" in data)) {
    return null;
  }
  const raw = data as Record<string, unknown>;
  if (typeof raw.senderId !== "string" || raw.senderId.length === 0) return null;
  switch (raw.type) {
    case "hello":
      return { type: "hello", senderId: raw.senderId };
    case "leave":
      return { type: "leave", senderId: raw.senderId };
    case "state":
      if (
        typeof raw.workspaceKey !== "string" ||
        !isStringArray(raw.threadKeys) ||
        typeof raw.lockHeld !== "boolean"
      ) {
        return null;
      }
      return {
        type: "state",
        senderId: raw.senderId,
        workspaceKey: raw.workspaceKey,
        threadKeys: raw.threadKeys,
        lockHeld: raw.lockHeld,
      };
    case "focus-thread":
      if (typeof raw.targetId !== "string" || !isScopedThreadRef(raw.threadRef)) {
        return null;
      }
      return {
        type: "focus-thread",
        senderId: raw.senderId,
        targetId: raw.targetId,
        threadRef: {
          environmentId: raw.threadRef.environmentId as EnvironmentId,
          threadId: raw.threadRef.threadId as ThreadId,
        },
      };
    default:
      return null;
  }
}

function createInstanceId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    // oxlint-disable-next-line effecttsgo/crypto-random-uuid -- Per-window ephemeral identity for cross-window BroadcastChannel presence.
    return crypto.randomUUID();
  }
  return `win-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function readLocalOpenThreadKeys(workspaceKey: string): string[] {
  const keys = new Set<string>();
  const layout = selectProjectWorkspaceLayout(useWorkspacePaneStore.getState(), workspaceKey);
  for (const target of layout.panes.slice(0, layout.paneCount)) {
    if (target !== null && "threadId" in target) {
      keys.add(scopedThreadKey(target));
    }
  }
  for (const popout of useThreadPopoutStore.getState().popouts) {
    keys.add(popout.key);
  }
  return [...keys].toSorted();
}

function readLocationWorkspaceKey(router: AnyRouter, previousWorkspaceKey: string | null): string {
  const location = router.state.location;
  const search = location?.search;
  const workspaceSearch =
    search && typeof search === "object" && "workspace" in search
      ? (search as { workspace?: unknown }).workspace
      : undefined;
  return (
    resolveRetainedWorkspaceKey({
      pathname: location?.pathname ?? "/workspace",
      workspaceSearch,
      previousWorkspaceKey,
    }) ?? DEFAULT_WORKSPACE_KEY
  );
}

function isThreadOpenInLocalWorkspace(threadRef: ScopedThreadRef, workspaceKey: string): boolean {
  const targetKey = scopedThreadKey(threadRef);
  const layout = selectProjectWorkspaceLayout(useWorkspacePaneStore.getState(), workspaceKey);
  return layout.panes
    .slice(0, layout.paneCount)
    .some(
      (target) => target !== null && "threadId" in target && scopedThreadKey(target) === targetKey,
    );
}

function findPeerOwningThread(threadRef: ScopedThreadRef): string | null {
  const targetKey = scopedThreadKey(threadRef);
  for (const [peerId, peer] of peersById) {
    if (peer.threadKeys.has(targetKey)) return peerId;
  }
  return null;
}

/**
 * If the thread is already open in a local popout or another live window on this computer
 * (and not already visible in a pane of `currentWorkspaceKey`), focuses that window/pane
 * and returns `true` so the caller does not open a duplicate.
 */
export function focusThreadInOtherWindow(
  threadRef: ScopedThreadRef,
  currentWorkspaceKey?: string,
): boolean {
  if (revealThreadPopout(threadRef)) return true;
  const resolvedWorkspaceKey =
    currentWorkspaceKey ?? activeRuntime?.getWorkspaceKey() ?? DEFAULT_WORKSPACE_KEY;
  if (isThreadOpenInLocalWorkspace(threadRef, resolvedWorkspaceKey)) return false;
  const ownerPeerId = findPeerOwningThread(threadRef);
  if (ownerPeerId === null) return false;
  if (activeRuntime?.channel) {
    const message: WorkspaceWindowSyncMessage = {
      type: "focus-thread",
      senderId: activeRuntime.instanceId,
      targetId: ownerPeerId,
      threadRef,
    };
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- BroadcastChannel is scoped to the origin.
    activeRuntime.channel.postMessage(message);
  }
  return true;
}

/**
 * Coordinates live open pane threads across windows/tabs on the same origin via BroadcastChannel
 * with zero-polling Web Locks crash cleanup.
 */
export function startWorkspaceWindowSync(router: AnyRouter): () => void {
  activeRuntime?.dispose();

  const instanceId = createInstanceId();
  let disposed = false;
  let lockHeld = false;
  let retainedWorkspaceKey: string | null = null;
  let lastBroadcastSignature: string | null = null;
  let releaseOwnLock: (() => void) | null = null;

  const currentWorkspaceKey = (): string => {
    retainedWorkspaceKey = readLocationWorkspaceKey(router, retainedWorkspaceKey);
    return retainedWorkspaceKey;
  };

  let channel: BroadcastChannel | null = null;
  try {
    if (typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel(WORKSPACE_WINDOW_SYNC_CHANNEL);
    }
  } catch {
    channel = null;
  }

  const post = (message: WorkspaceWindowSyncMessage) => {
    if (disposed || channel === null) return;
    try {
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- BroadcastChannel is scoped to the origin.
      channel.postMessage(message);
    } catch {}
  };

  const broadcastState = (force = false) => {
    if (disposed) return;
    const workspaceKey = currentWorkspaceKey();
    const threadKeys = readLocalOpenThreadKeys(workspaceKey);
    const signature = `${workspaceKey}\0${lockHeld ? "1" : "0"}\0${threadKeys.join("\0")}`;
    if (!force && signature === lastBroadcastSignature) return;
    lastBroadcastSignature = signature;
    post({
      type: "state",
      senderId: instanceId,
      workspaceKey,
      threadKeys,
      lockHeld,
    });
  };

  const removePeer = (peerId: string) => {
    const watcher = lockWatchersByPeer.get(peerId);
    if (watcher) {
      lockWatchersByPeer.delete(peerId);
      watcher.abort();
    }
    if (peersById.delete(peerId)) {
      recomputeOtherWindowOpenThreadKeys();
    }
  };

  const watchPeerLock = (peerId: string) => {
    if (
      disposed ||
      lockWatchersByPeer.has(peerId) ||
      typeof navigator === "undefined" ||
      !navigator.locks ||
      typeof navigator.locks.request !== "function"
    ) {
      return;
    }
    const controller = new AbortController();
    lockWatchersByPeer.set(peerId, controller);
    try {
      void navigator.locks
        .request(
          `${WORKSPACE_WINDOW_LOCK_PREFIX}${peerId}`,
          { mode: "shared", signal: controller.signal },
          () => {
            if (!disposed && !controller.signal.aborted) {
              removePeer(peerId);
            }
          },
        )
        .catch(() => undefined);
    } catch {
      lockWatchersByPeer.delete(peerId);
    }
  };

  const onMessage = (event: MessageEvent<unknown>) => {
    if (disposed) return;
    const message = parseSyncMessage(event.data);
    if (message === null || message.senderId === instanceId) return;

    switch (message.type) {
      case "hello":
        broadcastState(true);
        return;
      case "leave":
        removePeer(message.senderId);
        return;
      case "state": {
        peersById.set(message.senderId, {
          workspaceKey: message.workspaceKey,
          threadKeys: new Set(message.threadKeys),
        });
        recomputeOtherWindowOpenThreadKeys();
        useWorkspacePaneStore
          .getState()
          .clearHiddenThreads(currentWorkspaceKey(), otherWindowOpenThreadKeys);
        if (message.lockHeld) {
          watchPeerLock(message.senderId);
        }
        return;
      }
      case "focus-thread": {
        if (message.targetId !== instanceId) return;
        if (revealThreadPopout(message.threadRef)) return;
        const workspaceKey = currentWorkspaceKey();
        if (!isThreadOpenInLocalWorkspace(message.threadRef, workspaceKey)) return;
        useWorkspacePaneStore.getState().assignThread(workspaceKey, message.threadRef);
        if (!isWorkspacePath(router.state.location?.pathname ?? "")) {
          void router.navigate({ to: "/workspace", search: { workspace: workspaceKey } });
        }
        if (typeof window !== "undefined") {
          if (window.desktopBridge?.revealWindow) {
            void window.desktopBridge.revealWindow().catch(() => undefined);
          } else {
            window.focus();
          }
        }
        return;
      }
    }
  };

  channel?.addEventListener("message", onMessage);

  // Hold a per-window exclusive Web Lock for the lifetime of this renderer. If the
  // window crashes or closes without firing pagehide/beforeunload, the browser releases
  // the lock immediately and peers watching it drop our stale state without polling.
  if (
    typeof navigator !== "undefined" &&
    navigator.locks &&
    typeof navigator.locks.request === "function"
  ) {
    try {
      void navigator.locks
        .request(`${WORKSPACE_WINDOW_LOCK_PREFIX}${instanceId}`, { mode: "exclusive" }, () => {
          if (disposed) return;
          lockHeld = true;
          broadcastState(true);
          return new Promise<void>((resolve) => {
            releaseOwnLock = resolve;
          });
        })
        .catch(() => undefined);
    } catch {}
  }

  const syncLocal = () => broadcastState(false);
  const unsubscribePaneStore = useWorkspacePaneStore.subscribe(syncLocal);
  const unsubscribePopoutStore = useThreadPopoutStore.subscribe(syncLocal);
  const unsubscribeRouter = router.subscribe("onResolved", syncLocal);

  let sentLeave = false;
  const sendLeave = () => {
    if (sentLeave) return;
    sentLeave = true;
    post({ type: "leave", senderId: instanceId });
  };
  if (typeof window !== "undefined") {
    window.addEventListener("pagehide", sendLeave);
    window.addEventListener("beforeunload", sendLeave);
  }

  post({ type: "hello", senderId: instanceId });
  broadcastState(true);

  const dispose = () => {
    if (disposed) return;
    sendLeave();
    disposed = true;
    unsubscribePaneStore();
    unsubscribePopoutStore();
    unsubscribeRouter();
    if (typeof window !== "undefined") {
      window.removeEventListener("pagehide", sendLeave);
      window.removeEventListener("beforeunload", sendLeave);
    }
    channel?.removeEventListener("message", onMessage);
    channel?.close();
    for (const watcher of lockWatchersByPeer.values()) watcher.abort();
    lockWatchersByPeer.clear();
    peersById.clear();
    recomputeOtherWindowOpenThreadKeys();
    releaseOwnLock?.();
    releaseOwnLock = null;
    if (activeRuntime?.instanceId === instanceId) {
      activeRuntime = null;
    }
  };

  activeRuntime = { instanceId, channel, getWorkspaceKey: currentWorkspaceKey, dispose };
  return dispose;
}
