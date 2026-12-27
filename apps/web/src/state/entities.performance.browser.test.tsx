import { RegistryContext } from "@effect/atom-react";
import type {
  EnvironmentProject,
  EnvironmentShellState,
} from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it, vi } from "vite-plus/test";

import { act, render } from "../../test/render";
import { useEnvironmentBootstrapComplete, useProjectsSelector, useThreadTitle } from "./entities";
import { environmentProjects } from "./projects";
import { environmentShell } from "./shell";
import { environmentThreadDetails, environmentThreadShells } from "./threads";

describe("pane title subscriptions", () => {
  it("ignores unchanged titles and detail activity, and restores the detail fallback when the shell disappears", async () => {
    const registry = AtomRegistry.make();
    using _registry = { [Symbol.dispose]: () => registry.dispose() };
    const ref = {
      environmentId: EnvironmentId.make("title-performance"),
      threadId: ThreadId.make("thread"),
    };
    // These fake atoms only expose the title, which is all the hook reads.
    const shell = Atom.make<{ title: string } | null>(null);
    const detail = Atom.make<{ title: string } | null>(null);
    using _shellSpy = vi
      .spyOn(environmentThreadShells, "threadShellAtom")
      .mockReturnValue(shell as never);
    using _detailSpy = vi
      .spyOn(environmentThreadDetails, "threadAtom")
      .mockReturnValue(detail as never);
    // The chat owns the detail subscription even when the title reads only the shell.
    const releaseDetail = registry.mount(detail);
    using _detail = { [Symbol.dispose]: releaseDetail };
    registry.set(shell, { title: "Shell title" });
    registry.set(detail, { title: "Cached detail title" });
    let renders = 0;
    let title: string | null = null;
    function Probe() {
      title = useThreadTitle(ref);
      renders += 1;
      return null;
    }
    // Pure atom subscription check; no router context needed.
    await using _screen = await render(
      <RegistryContext.Provider value={registry}>
        <Probe />
      </RegistryContext.Provider>,
      { router: false },
    );
    expect(title).toBe("Shell title");
    const initialRenders = renders;
    await act(() => registry.set(shell, { title: "Shell title" }));
    await act(() => registry.set(detail, { title: "New detail title" }));
    expect(renders).toBe(initialRenders);

    await act(() => registry.set(shell, { title: "Renamed shell" }));
    expect(title).toBe("Renamed shell");
    await act(() => registry.set(shell, null));
    expect(title).toBe("New detail title");
    await act(() => registry.set(detail, { title: "Renamed detail" }));
    expect(title).toBe("Renamed detail");
  });
});

const EMPTY_SHELL_STATE: EnvironmentShellState = {
  snapshot: Option.none(),
  status: "empty",
  error: Option.none(),
  generation: 0,
  removedAt: new Map(),
};

describe("pane bootstrap subscriptions", () => {
  it("updates nine loading guards on bootstrap and reconnect, without rerendering them for shell activity", async () => {
    const registry = AtomRegistry.make();
    using _registry = { [Symbol.dispose]: () => registry.dispose() };
    const environmentId = EnvironmentId.make("pane-performance");
    const shell = Atom.make<EnvironmentShellState>(EMPTY_SHELL_STATE);
    using _shellSpy = vi.spyOn(environmentShell, "stateValueAtom").mockReturnValue(shell as never);
    let renders = 0;
    const values: boolean[] = [];
    function Probe({ index }: { index: number }) {
      values[index] = useEnvironmentBootstrapComplete(environmentId);
      renders += 1;
      return null;
    }
    // Pure atom subscription check; no router context needed.
    await using _screen = await render(
      <RegistryContext.Provider value={registry}>
        {Array.from({ length: 9 }, (_, index) => (
          <Probe key={index} index={index} />
        ))}
      </RegistryContext.Provider>,
      { router: false },
    );
    expect(values).toEqual(Array(9).fill(false));
    const snapshot = {
      schemaVersion: 2,
      archivedThreads: [],
      snapshotSequence: 1,
      updatedAt: "2026-09-30T00:00:00Z",
      projects: [],
      threads: [],
    };
    await act(() =>
      registry.set(shell, {
        ...EMPTY_SHELL_STATE,
        snapshot: Option.some(snapshot),
        status: "live",
      }),
    );
    expect(values).toEqual(Array(9).fill(true));
    const bootstrappedRenders = renders;
    for (let sequence = 2; sequence <= 101; sequence += 1) {
      await act(() =>
        registry.set(shell, {
          ...EMPTY_SHELL_STATE,
          snapshot: Option.some({ ...snapshot, snapshotSequence: sequence }),
          status: "live",
        }),
      );
    }
    expect(renders).toBe(bootstrappedRenders);
    await act(() => registry.set(shell, EMPTY_SHELL_STATE));
    expect(values).toEqual(Array(9).fill(false));
  });
});

describe("pane project subscriptions", () => {
  it("re-renders for the projects a pane selects, not for the others", async () => {
    const registry = AtomRegistry.make();
    using _registry = { [Symbol.dispose]: () => registry.dispose() };
    const project = (id: string, title: string) =>
      ({ id: ProjectId.make(id), title }) as EnvironmentProject;
    const projects = Atom.make<ReadonlyArray<EnvironmentProject>>([
      project("own", "Own"),
      project("other", "Other"),
    ]);
    using _projects = vi
      .spyOn(environmentProjects, "projectsAtom", "get")
      .mockReturnValue(projects as never);
    let renders = 0;
    let selected: ReadonlyArray<{ title: string }> = [];
    function Probe() {
      // A new object per read, as the machine picker's options are.
      selected = useProjectsSelector((all) =>
        all.filter(({ id }) => id === "own").map(({ title }) => ({ title })),
      );
      renders += 1;
      return null;
    }
    // Pure atom subscription check; no router context needed.
    await using _screen = await render(
      <RegistryContext.Provider value={registry}>
        <Probe />
      </RegistryContext.Provider>,
      { router: false },
    );
    const initialRenders = renders;
    await act(() => registry.set(projects, [project("own", "Own"), project("other", "Renamed")]));
    expect(renders).toBe(initialRenders);
    await act(() => registry.set(projects, [project("own", "Renamed own")]));
    expect(selected).toEqual([{ title: "Renamed own" }]);
  });
});
