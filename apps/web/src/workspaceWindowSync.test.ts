import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { AnyRouter } from "@tanstack/react-router";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

class SharedBroadcastChannel {
  static readonly open = new Set<SharedBroadcastChannel>();
  readonly listeners = new Set<(event: { data: unknown }) => void>();
  closed = false;

  constructor(readonly name: string) {
    SharedBroadcastChannel.open.add(this);
  }

  addEventListener(_type: string, listener: (event: { data: unknown }) => void) {
    this.listeners.add(listener);
  }

  removeEventListener(_type: string, listener: (event: { data: unknown }) => void) {
    this.listeners.delete(listener);
  }

  postMessage(data: unknown) {
    if (this.closed) return;
    for (const channel of SharedBroadcastChannel.open) {
      if (channel !== this && !channel.closed && channel.name === this.name) {
        for (const listener of channel.listeners) {
          listener({ data });
        }
      }
    }
  }

  close() {
    this.closed = true;
    SharedBroadcastChannel.open.delete(this);
    this.listeners.clear();
  }
}

class FakeLockManager {
  private readonly exclusiveHolders = new Map<string, () => void>();
  private readonly sharedWaiters = new Map<
    string,
    Array<{ readonly run: () => void; readonly signal?: AbortSignal | undefined }>
  >();

  request(
    name: string,
    options: { readonly mode?: "exclusive" | "shared"; readonly signal?: AbortSignal },
    callback: () => unknown,
  ): Promise<void> {
    if (options.mode === "shared") {
      if (!this.exclusiveHolders.has(name)) {
        if (!options.signal?.aborted) {
          callback();
        }
        return Promise.resolve();
      }
      return new Promise<void>((resolve, reject) => {
        const entry = {
          run: () => {
            if (!options.signal?.aborted) callback();
            resolve();
          },
          signal: options.signal,
        };
        const list = this.sharedWaiters.get(name) ?? [];
        list.push(entry);
        this.sharedWaiters.set(name, list);
        options.signal?.addEventListener(
          "abort",
          () => {
            const current = this.sharedWaiters.get(name);
            if (current) {
              this.sharedWaiters.set(
                name,
                current.filter((candidate) => candidate !== entry),
              );
            }
            reject(new DOMException("Aborted", "AbortError"));
          },
          { once: true },
        );
      });
    }

    const release = () => {
      if (this.exclusiveHolders.get(name) !== release) return;
      this.exclusiveHolders.delete(name);
      const waiters = this.sharedWaiters.get(name) ?? [];
      this.sharedWaiters.delete(name);
      for (const waiter of waiters) waiter.run();
    };
    this.exclusiveHolders.set(name, release);
    const held = callback();
    return Promise.resolve(held)
      .then(() => undefined)
      .finally(release);
  }

  forceReleaseAll(): void {
    const releases = Array.from(this.exclusiveHolders.values());
    for (const release of releases) release();
  }
}

function makeFakeRouter(initial: { pathname: string; search?: Record<string, unknown> }) {
  const listeners = new Set<() => void>();
  const navigate = vi.fn(async (options: { to: string; search?: Record<string, unknown> }) => {
    router.state.location = {
      pathname: options.to,
      search: options.search ?? {},
    };
    for (const listener of listeners) listener();
  });
  const router = {
    state: {
      location: {
        pathname: initial.pathname,
        search: initial.search ?? {},
      },
    },
    subscribe(_event: string, listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    navigate,
  };
  return {
    router: router as unknown as AnyRouter,
    navigate,
    setLocation(pathname: string, search: Record<string, unknown> = {}) {
      router.state.location = { pathname, search };
      for (const listener of listeners) listener();
    },
  };
}

function makeMemoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
  };
}

describe("workspaceWindowSync", () => {
  afterEach(() => {
    SharedBroadcastChannel.open.clear();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("syncs open pane threads across windows, clears hidden duplicates, and focuses the owning window", async () => {
    const storage = makeMemoryStorage();
    const locks = new FakeLockManager();
    const revealWindow = vi.fn(async () => undefined);
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("BroadcastChannel", SharedBroadcastChannel);
    vi.stubGlobal("navigator", { locks });
    vi.stubGlobal("window", {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      focus: vi.fn(),
      desktopBridge: { revealWindow },
    });

    vi.resetModules();
    const storeA = await import("./workspacePaneStore");
    const syncA = await import("./workspaceWindowSync");

    vi.resetModules();
    const storeB = await import("./workspacePaneStore");
    const syncB = await import("./workspaceWindowSync");

    const envId = EnvironmentId.make("jeff");
    const threadOne = scopeThreadRef(envId, ThreadId.make("thread-1"));
    const threadTwo = scopeThreadRef(envId, ThreadId.make("thread-2"));
    const threadThree = scopeThreadRef(envId, ThreadId.make("thread-3"));

    // Window A has two panes, then shrinks to one so threadTwo sits in a hidden slot.
    storeA.useWorkspacePaneStore.getState().setPaneCount("win-a", 2);
    storeA.useWorkspacePaneStore.getState().assignThread("win-a", threadOne, 0);
    storeA.useWorkspacePaneStore.getState().assignThread("win-a", threadTwo, 1);
    storeA.useWorkspacePaneStore.getState().focusPane("win-a", 0);
    storeA.useWorkspacePaneStore.getState().setPaneCount("win-a", 1);

    const routerA = makeFakeRouter({ pathname: "/workspace", search: { workspace: "win-a" } });
    const routerB = makeFakeRouter({ pathname: "/workspace", search: { workspace: "win-b" } });

    const disposeA = syncA.startWorkspaceWindowSync(routerA.router);
    const disposeB = syncB.startWorkspaceWindowSync(routerB.router);
    try {
      // Window B immediately discovers Window A's visible thread (not its hidden slot).
      expect([...syncB.getOtherWindowOpenThreadKeys()]).toEqual([scopedThreadKey(threadOne)]);

      // Window B opens threadTwo (which was hidden in Window A) and threadThree.
      storeB.useWorkspacePaneStore.getState().setPaneCount("win-b", 2);
      storeB.useWorkspacePaneStore.getState().assignThread("win-b", threadTwo, 0);
      storeB.useWorkspacePaneStore.getState().assignThread("win-b", threadThree, 1);

      expect([...syncA.getOtherWindowOpenThreadKeys()]).toEqual(
        [scopedThreadKey(threadTwo), scopedThreadKey(threadThree)].toSorted(),
      );
      // Window A cleared threadTwo from its hidden slot so expanding won't duplicate it.
      storeA.useWorkspacePaneStore.getState().setPaneCount("win-a", 2);
      expect(
        storeA.selectProjectWorkspaceLayout(storeA.useWorkspacePaneStore.getState(), "win-a")
          .panes[1],
      ).toBeNull();

      // Window A opens Settings overlay; Window B tries to open threadOne.
      routerA.setLocation("/settings");
      expect(syncB.focusThreadInOtherWindow(threadOne, "win-b")).toBe(true);
      expect(routerA.navigate).toHaveBeenCalledWith({
        to: "/workspace",
        search: { workspace: "win-a" },
      });
      expect(revealWindow).toHaveBeenCalledTimes(1);

      // Opening a thread already open in Window B stays local (returns false).
      expect(syncB.focusThreadInOtherWindow(threadTwo, "win-b")).toBe(false);

      // Clearing threadOne in Window A makes it available again in Window B.
      storeA.useWorkspacePaneStore.getState().clearPane("win-a", 0);
      expect([...syncB.getOtherWindowOpenThreadKeys()]).toEqual([]);
    } finally {
      disposeB();
      disposeA();
    }
  });

  it("removes a crashed peer's threads when its Web Lock releases without a leave event", async () => {
    const storage = makeMemoryStorage();
    const locks = new FakeLockManager();
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("BroadcastChannel", SharedBroadcastChannel);
    vi.stubGlobal("navigator", { locks });
    vi.stubGlobal("window", {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      focus: vi.fn(),
    });

    vi.resetModules();
    const storeA = await import("./workspacePaneStore");
    const syncA = await import("./workspaceWindowSync");

    vi.resetModules();
    const syncB = await import("./workspaceWindowSync");

    const threadRef = scopeThreadRef(EnvironmentId.make("jeff"), ThreadId.make("crashed-thread"));
    storeA.useWorkspacePaneStore.getState().assignThread("win-a", threadRef, 0);

    const routerA = makeFakeRouter({ pathname: "/workspace", search: { workspace: "win-a" } });
    const routerB = makeFakeRouter({ pathname: "/workspace", search: { workspace: "win-b" } });

    const disposeA = syncA.startWorkspaceWindowSync(routerA.router);
    const disposeB = syncB.startWorkspaceWindowSync(routerB.router);
    try {
      expect([...syncB.getOtherWindowOpenThreadKeys()]).toEqual([scopedThreadKey(threadRef)]);

      // Simulate an abrupt crash: release locks without calling disposeA() / sending "leave".
      locks.forceReleaseAll();
      await Promise.resolve();

      expect([...syncB.getOtherWindowOpenThreadKeys()]).toEqual([]);
    } finally {
      disposeB();
      disposeA();
    }
  });
});
