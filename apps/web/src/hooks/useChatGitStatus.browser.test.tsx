import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../test/render";
import { useChatGitStatus } from "./useChatGitStatus";

const vcs = vi.hoisted(() => ({ status: vi.fn(), refresh: vi.fn() }));
vi.mock("../state/vcs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/vcs")>()),
  vcsEnvironment: {
    status: vcs.status,
    refreshStatus: { label: "vcsRefreshStatus", run: vcs.refresh },
  },
}));

// The hook listens for the thread's workspace mutation id instead of taking it as a prop.
const mutationIdAtom = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("../state/threads", async (importOriginal) => {
  const original = await importOriginal<typeof import("../state/threads")>();
  return {
    ...original,
    environmentThreadDetails: {
      ...original.environmentThreadDetails,
      workspaceMutationIdAtom: () => mutationIdAtom.current,
    },
  };
});

const environmentId = EnvironmentId.make("test");
const detailRef = { environmentId, threadId: ThreadId.make("thread") };

function ChatStatus() {
  useChatGitStatus({ environmentId, cwd: "/repo", threadKey: "thread", detailRef });
  return null;
}

it("refreshes the checkout through the RPC and keeps the status subscription mounted", async () => {
  vcs.status.mockReset();
  vcs.refresh.mockReset();
  const subscribe = vi.fn();
  const unsubscribe = vi.fn();
  const status = Atom.make((get) => {
    subscribe();
    get.addFinalizer(unsubscribe);
    return AsyncResult.initial();
  });
  vcs.status.mockReturnValue(status);
  vcs.refresh.mockImplementation(() => Effect.void);
  const registry = AtomRegistry.make();
  const mutationId = Atom.make<string | null>(null);
  mutationIdAtom.current = mutationId;
  const element = (
    <RegistryContext.Provider value={registry}>
      <ChatStatus />
    </RegistryContext.Provider>
  );

  try {
    // Hook-only harness; does not read router context.
    await using screen = await render(element, { router: false });
    expect(subscribe).toHaveBeenCalledOnce();
    expect(vcs.refresh).not.toHaveBeenCalled();

    registry.set(mutationId, "command-completed");
    await screen.rerender(element);
    registry.set(mutationId, "command-completed");
    await screen.rerender(element);
    expect(vcs.refresh).toHaveBeenCalledExactlyOnceWith(registry, {
      environmentId,
      input: { cwd: "/repo", localOnly: true },
    });
    expect(subscribe).toHaveBeenCalledOnce();
    expect(unsubscribe).not.toHaveBeenCalled();
  } finally {
    registry.dispose();
  }
});
