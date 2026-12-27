import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2Subagent } from "@t3tools/contracts/orchestrationV2";
import type { ProfileSummary } from "@t3tools/contracts/profiles";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerConfig } from "@t3tools/contracts/server";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  buildWorkspaceThreadPickerItems,
  countRunningWorkspaceSubagents,
  createWorkspaceRunningSubagentsAtomFamily,
  filterWorkspaceThreadPickerItems,
  isProfileOnlyWorkspaceProject,
  mergeWorkspaceRunningSubagents,
  resolveWorkspaceProfileEnvironments,
  runningWorkspaceSubagentsByParent,
  type WorkspaceThreadPickerProject,
} from "./workspacePaneThreadPicker";

const environmentId = EnvironmentId.make("local");
const projectA = ProjectId.make("project-a");
const projectB = ProjectId.make("project-b");

function thread(
  id: string,
  projectId: ProjectId,
  options: {
    readonly archived?: boolean;
    readonly createdAt?: string;
    readonly scheduled?: boolean;
  } = {},
): EnvironmentThreadShell {
  return {
    id: ThreadId.make(id),
    projectId,
    environmentId,
    title: `Thread ${id}`,
    lineage: { parentThreadId: null, relationshipToParent: null },
    runtime: null,
    createdAt: options.createdAt ?? "2026-09-01T00:00:00.000Z",
    archivedAt: options.archived ? "2026-09-02T00:00:00.000Z" : null,
    ...(options.scheduled ? { scheduled: true } : {}),
  } as EnvironmentThreadShell;
}

const projects = [
  {
    projectKey: "group-a",
    displayName: "Project A",
    memberProjectRefs: [{ environmentId, projectId: projectA }],
  },
  {
    projectKey: "group-b",
    displayName: "Project B",
    memberProjectRefs: [{ environmentId, projectId: projectB }],
  },
] satisfies WorkspaceThreadPickerProject[];

describe("workspace pane thread picker", () => {
  it("excludes open threads already visible in a pane", () => {
    const items = buildWorkspaceThreadPickerItems({
      threads: [
        thread("available", projectA, { createdAt: "2026-09-03T00:00:00.000Z" }),
        thread("already-open", projectA),
        thread("archived", projectB, { archived: true }),
      ],
      projects,
      paneTargets: [scopeThreadRef(environmentId, ThreadId.make("already-open"))],
    });

    expect(items.map((item) => [item.threadRef.threadId, item.paneIndex])).toEqual([
      ["available", null],
    ]);
  });

  it("makes a thread available again when its pane is cleared", () => {
    const input = { threads: [thread("a", projectA)], projects };
    expect(
      buildWorkspaceThreadPickerItems({
        ...input,
        paneTargets: [scopeThreadRef(environmentId, ThreadId.make("a"))],
      }),
    ).toEqual([]);
    expect(
      buildWorkspaceThreadPickerItems({ ...input, paneTargets: [null] }).map(
        (item) => item.threadRef.threadId,
      ),
    ).toEqual(["a"]);
  });

  it("filters project history separately from all open threads and searches across machines", () => {
    const remoteId = EnvironmentId.make("remote");
    const items = buildWorkspaceThreadPickerItems({
      threads: [
        thread("a", projectA),
        thread("b", projectB),
        thread("settled-a", projectA),
        { ...thread("a", projectA), environmentId: remoteId },
      ],
      projects: [
        {
          ...projects[0]!,
          memberProjectRefs: [
            ...projects[0]!.memberProjectRefs,
            { environmentId: remoteId, projectId: projectA },
          ],
        },
        projects[1]!,
      ],
      paneTargets: [null, scopeThreadRef(environmentId, ThreadId.make("a"))],
      settledThreadKeys: new Set([`${environmentId}:settled-a`]),
      environmentLabels: new Map([
        [environmentId, "Mac"],
        [remoteId, "Fred"],
      ]),
    });
    const select = (projectKey: string | null, status: "all" | "open" | "settled", query = "") =>
      filterWorkspaceThreadPickerItems(items, { projectKey, status, query });
    expect(select("group-a", "all")).toHaveLength(2);
    expect(select("group-a", "settled").map((item) => item.title)).toEqual(["Thread settled-a"]);
    expect(select(null, "open")).toHaveLength(2);
    expect(
      select(null, "open", "  FRED project A ").map((item) => [
        item.environmentLabel,
        item.paneIndex,
      ]),
    ).toEqual([["Fred", null]]);
    expect(select(null, "open", "Mac").map((item) => item.title)).toEqual(["Thread b"]);
    expect(select("group-b", "all", "Fred")).toEqual([]);
    expect(select(null, "all", "missing")).toEqual([]);
  });

  it("marks settled threads without removing them from the picker", () => {
    const items = buildWorkspaceThreadPickerItems({
      threads: [thread("open", projectA), thread("settled", projectA)],
      projects,
      paneTargets: [scopeThreadRef(environmentId, ThreadId.make("settled"))],
      settledThreadKeys: new Set([`${environmentId}:settled`]),
    });

    expect(items.map(({ title, status }) => ({ title, status }))).toEqual([
      { title: "Thread open", status: "open" },
      { title: "Thread settled", status: "settled" },
    ]);
  });

  it("excludes open threads visible in another window and marks settled ones", () => {
    const items = buildWorkspaceThreadPickerItems({
      threads: [
        thread("available", projectA),
        thread("open-other-window", projectA),
        thread("settled-other-window", projectA),
      ],
      projects,
      paneTargets: [],
      otherWindowOpenThreadKeys: new Set([
        `${environmentId}:open-other-window`,
        `${environmentId}:settled-other-window`,
      ]),
      settledThreadKeys: new Set([`${environmentId}:settled-other-window`]),
    });

    expect(
      items.map(({ threadRef, status, paneIndex, openInOtherWindow }) => ({
        id: threadRef.threadId,
        status,
        paneIndex,
        openInOtherWindow: openInOtherWindow ?? false,
      })),
    ).toEqual([
      { id: "available", status: "open", paneIndex: null, openInOtherWindow: false },
      { id: "settled-other-window", status: "settled", paneIndex: null, openInOtherWindow: true },
    ]);
  });

  it("separates scheduled threads from regular all-thread and project views", () => {
    const remoteId = EnvironmentId.make("remote");
    const items = buildWorkspaceThreadPickerItems({
      threads: [
        thread("manual-a", projectA),
        thread("started-sched", projectA, { scheduled: true }),
        thread("bound-sched", projectB),
        thread("open-in-pane-sched", projectA, { scheduled: true }),
        { ...thread("settled-sched", projectA, { scheduled: true }), environmentId: remoteId },
      ],
      projects: [
        {
          ...projects[0]!,
          memberProjectRefs: [
            ...projects[0]!.memberProjectRefs,
            { environmentId: remoteId, projectId: projectA },
          ],
        },
        projects[1]!,
      ],
      paneTargets: [scopeThreadRef(environmentId, ThreadId.make("open-in-pane-sched"))],
      settledThreadKeys: new Set([`${remoteId}:settled-sched`]),
      scheduledThreadKeys: new Set([`${environmentId}:bound-sched`]),
      environmentLabels: new Map([
        [environmentId, "Jeff"],
        [remoteId, "Fred"],
      ]),
    });

    expect(
      filterWorkspaceThreadPickerItems(items, { projectKey: null, status: "all", query: "" }).map(
        (item) => item.threadRef.threadId,
      ),
    ).toEqual(["manual-a"]);
    expect(
      filterWorkspaceThreadPickerItems(items, {
        projectKey: "group-b",
        status: "all",
        query: "",
      }),
    ).toEqual([]);
    expect(
      filterWorkspaceThreadPickerItems(items, {
        projectKey: null,
        scheduled: true,
        status: "all",
        query: "",
      }).map((item) => [item.threadRef.threadId, item.status]),
    ).toEqual([
      ["bound-sched", "open"],
      ["settled-sched", "settled"],
      ["started-sched", "open"],
    ]);
    expect(
      filterWorkspaceThreadPickerItems(items, {
        projectKey: null,
        scheduled: true,
        status: "settled",
        query: "fred project a",
      }).map((item) => item.threadRef.threadId),
    ).toEqual(["settled-sched"]);
  });

  it("isolates collaborator profile threads from regular and scheduled views", () => {
    const emileEnvId = EnvironmentId.make("emile-env");
    const items = buildWorkspaceThreadPickerItems({
      threads: [
        thread("admin-open", projectA),
        thread("admin-sched", projectA, { scheduled: true }),
        { ...thread("emile-open", projectA), environmentId: emileEnvId },
        { ...thread("emile-sched", projectB, { scheduled: true }), environmentId: emileEnvId },
        { ...thread("emile-settled", projectB), environmentId: emileEnvId },
      ],
      projects: [
        {
          ...projects[0]!,
          memberProjectRefs: [
            ...projects[0]!.memberProjectRefs,
            { environmentId: emileEnvId, projectId: projectA },
          ],
        },
        {
          ...projects[1]!,
          memberProjectRefs: [
            ...projects[1]!.memberProjectRefs,
            { environmentId: emileEnvId, projectId: projectB },
          ],
        },
      ],
      paneTargets: [],
      settledThreadKeys: new Set([`${emileEnvId}:emile-settled`]),
      environmentLabels: new Map([
        [environmentId, "Jeff"],
        [emileEnvId, "Emile"],
      ]),
    });
    const excluded = new Set<EnvironmentId>([emileEnvId]);

    expect(
      filterWorkspaceThreadPickerItems(items, {
        projectKey: null,
        status: "all",
        query: "",
        excludedEnvironmentIds: excluded,
      }).map((item) => item.threadRef.threadId),
    ).toEqual(["admin-open"]);
    expect(
      filterWorkspaceThreadPickerItems(items, {
        projectKey: null,
        scheduled: true,
        status: "all",
        query: "",
        excludedEnvironmentIds: excluded,
      }).map((item) => item.threadRef.threadId),
    ).toEqual(["admin-sched"]);
    expect(
      filterWorkspaceThreadPickerItems(items, {
        projectKey: "group-a",
        status: "all",
        query: "",
        excludedEnvironmentIds: excluded,
      }).map((item) => item.threadRef.threadId),
    ).toEqual(["admin-open"]);
    expect(
      filterWorkspaceThreadPickerItems(items, {
        projectKey: null,
        profileEnvironmentId: emileEnvId,
        excludedEnvironmentIds: excluded,
        status: "all",
        query: "",
      }).map((item) => [item.threadRef.threadId, item.status]),
    ).toEqual([
      ["emile-open", "open"],
      ["emile-sched", "open"],
      ["emile-settled", "settled"],
    ]);
    expect(
      filterWorkspaceThreadPickerItems(items, {
        projectKey: null,
        profileEnvironmentId: emileEnvId,
        excludedEnvironmentIds: excluded,
        status: "settled",
        query: "project b",
      }).map((item) => item.threadRef.threadId),
    ).toEqual(["emile-settled"]);
  });

  it("resolves connected collaborator profile environments and detects profile-only projects", () => {
    const emileEnvId = EnvironmentId.make("emile-env");
    const extraProfileEnvId = EnvironmentId.make("extra-profile-env");
    const fredEnvId = EnvironmentId.make("fred-env");
    const serverConfigs = new Map<EnvironmentId, ServerConfig>([
      [
        environmentId,
        { environment: { label: "Jeff" }, managedPolicy: undefined } as unknown as ServerConfig,
      ],
      [
        fredEnvId,
        { environment: { label: "Fred" }, managedPolicy: undefined } as unknown as ServerConfig,
      ],
      [
        emileEnvId,
        {
          environment: { label: "TRAIND (Jeff)" },
          managedPolicy: { limits: { profiles: false } },
        } as unknown as ServerConfig,
      ],
      [
        extraProfileEnvId,
        {
          environment: { label: "Guest Profile" },
          managedPolicy: { limits: { profiles: false } },
        } as unknown as ServerConfig,
      ],
    ]);
    const managedProfiles = [
      {
        config: { id: "emile", label: "Emile" },
        environmentId: emileEnvId,
      } as unknown as ProfileSummary,
      {
        config: { id: "disconnected", label: "Offline" },
        environmentId: EnvironmentId.make("offline-env"),
      } as unknown as ProfileSummary,
    ];

    const emileScratchId = ProjectId.make("emile-scratch");
    expect(
      resolveWorkspaceProfileEnvironments({
        primaryEnvironmentId: environmentId,
        managedProfiles,
        serverConfigs,
        environmentLabels: new Map([[extraProfileEnvId, "Alex"]]),
        projects: [
          {
            id: emileScratchId,
            environmentId: emileEnvId,
            title: "No project",
            workspaceRoot: "/home/user/.t3-emile/scratch",
            isScratch: true,
          },
          {
            id: projectB,
            environmentId: emileEnvId,
            title: "TRAIND",
            workspaceRoot: "/workspace/traind",
          },
          {
            id: projectA,
            environmentId: emileEnvId,
            title: "Clocktower",
            workspaceRoot: "/workspace/clocktower",
          },
        ],
      }),
    ).toEqual([
      {
        environmentId: emileEnvId,
        label: "Emile",
        projects: [
          {
            projectRef: { environmentId: emileEnvId, projectId: projectA },
            title: "Clocktower",
            workspaceRoot: "/workspace/clocktower",
            isScratch: false,
          },
          {
            projectRef: { environmentId: emileEnvId, projectId: projectB },
            title: "TRAIND",
            workspaceRoot: "/workspace/traind",
            isScratch: false,
          },
          {
            projectRef: { environmentId: emileEnvId, projectId: emileScratchId },
            title: "No project",
            workspaceRoot: "/home/user/.t3-emile/scratch",
            isScratch: true,
          },
        ],
      },
      { environmentId: extraProfileEnvId, label: "Alex" },
    ]);

    const profileIds = new Set<EnvironmentId>([emileEnvId]);
    expect(
      isProfileOnlyWorkspaceProject(
        { memberProjectRefs: [{ environmentId: emileEnvId, projectId: projectA }] },
        profileIds,
      ),
    ).toBe(true);
    expect(
      isProfileOnlyWorkspaceProject(
        {
          memberProjectRefs: [
            { environmentId, projectId: projectA },
            { environmentId: emileEnvId, projectId: projectA },
          ],
        },
        profileIds,
      ),
    ).toBe(false);
  });

  it("keeps a collaborator's own remote profile in the main workspace when they have no other projects or remotes", () => {
    const localMacEnvId = EnvironmentId.make("emile-local-mac");
    const remoteProfileEnvId = EnvironmentId.make("emile-jeff-profile");
    const serverConfigs = new Map<EnvironmentId, ServerConfig>([
      [
        localMacEnvId,
        {
          environment: { label: "Emile's Mac" },
          managedPolicy: undefined,
        } as unknown as ServerConfig,
      ],
      [
        remoteProfileEnvId,
        {
          environment: { label: "TRAIND (Jeff)" },
          managedPolicy: { limits: { profiles: false } },
        } as unknown as ServerConfig,
      ],
    ]);

    // Collaborator with an empty local Mac (or only local scratch) sees their remote profile normally.
    expect(
      resolveWorkspaceProfileEnvironments({
        primaryEnvironmentId: localMacEnvId,
        managedProfiles: [],
        serverConfigs,
        projects: [
          {
            id: ProjectId.make("local-scratch"),
            environmentId: localMacEnvId,
            title: "No project",
            workspaceRoot: "/Users/emile/.t3/scratch",
            isScratch: true,
          },
          {
            id: projectA,
            environmentId: remoteProfileEnvId,
            title: "TRAIND",
            workspaceRoot: "/workspace/traind",
          },
        ],
      }),
    ).toEqual([]);

    // Admin on another Mac that has its own local project still sees the collaborator separated.
    expect(
      resolveWorkspaceProfileEnvironments({
        primaryEnvironmentId: localMacEnvId,
        managedProfiles: [],
        serverConfigs,
        environmentLabels: new Map([[remoteProfileEnvId, "Emile"]]),
        projects: [
          {
            id: projectB,
            environmentId: localMacEnvId,
            title: "My Local Project",
            workspaceRoot: "/Users/admin/local",
          },
          {
            id: projectA,
            environmentId: remoteProfileEnvId,
            title: "TRAIND",
            workspaceRoot: "/workspace/traind",
          },
        ],
      }),
    ).toEqual([
      {
        environmentId: remoteProfileEnvId,
        label: "Emile",
        projects: [
          {
            projectRef: { environmentId: remoteProfileEnvId, projectId: projectA },
            title: "TRAIND",
            workspaceRoot: "/workspace/traind",
            isScratch: false,
          },
        ],
      },
    ]);
  });
});

describe("subagents in workspace lists", () => {
  const child = (id: string, parent: string, running = true) => ({
    ...thread(id, projectA),
    lineage: {
      ...thread(id, projectA).lineage,
      parentThreadId: ThreadId.make(parent),
      relationshipToParent: "subagent" as const,
    },
    runtime: running ? ({ status: "running" } as EnvironmentThreadShell["runtime"]) : null,
  });

  it("shows parents and user forks, hides delegated and native children, and counts nested work", () => {
    const fork = {
      ...thread("fork", projectA),
      lineage: {
        ...thread("fork", projectA).lineage,
        parentThreadId: ThreadId.make("parent"),
        relationshipToParent: "fork" as const,
      },
    };
    const threads = [
      thread("parent", projectA),
      child("agent", "parent"),
      child("nested", "agent"),
      child("done", "parent", false),
      fork,
    ];
    const agentsByParent = runningWorkspaceSubagentsByParent(threads);
    expect(agentsByParent.get("local:parent")?.map((agent) => agent.id)).toEqual([
      "agent",
      "nested",
    ]);
    expect(agentsByParent.get("local:agent")?.map((agent) => agent.id)).toEqual(["nested"]);
    expect(agentsByParent.has("local:fork")).toBe(false);
    const items = buildWorkspaceThreadPickerItems({ threads, projects, paneTargets: [] });
    expect(
      items.map(({ title, runningSubagentCount }) => ({ title, runningSubagentCount })),
    ).toEqual([
      { title: "Thread fork", runningSubagentCount: 0 },
      { title: "Thread parent", runningSubagentCount: 2 },
    ]);
  });

  it("keeps counts environment-scoped and ignores archived work and lineage cycles", () => {
    const remote = {
      ...child("remote-agent", "parent"),
      environmentId: EnvironmentId.make("remote"),
    };
    const archived = { ...child("archived", "parent"), archivedAt: "2026-09-02T00:00:00.000Z" };
    const counts = countRunningWorkspaceSubagents([
      thread("parent", projectA),
      remote,
      archived,
      child("cycle", "cycle"),
    ]);
    expect(counts.get("local:parent") ?? 0).toBe(0);
    expect(counts.get("remote:parent")).toBe(1);
    expect(counts.has("local:cycle")).toBe(false);
  });

  it("keeps each menu's agent identities scoped to its parent environment", () => {
    const local = child("agent", "parent");
    const remote = { ...child("agent", "parent"), environmentId: EnvironmentId.make("remote") };
    const agents = runningWorkspaceSubagentsByParent([
      thread("parent", projectA),
      local,
      remote,
      { ...child("archived", "parent"), archivedAt: "2026-09-02T00:00:00.000Z" },
      child("done", "parent", false),
      child("cycle", "cycle"),
    ]);
    expect(agents.get("local:parent")).toEqual([local]);
    expect(agents.get("remote:parent")).toEqual([remote]);
    expect(agents.has("local:cycle")).toBe(false);
  });

  it("counts V2 native child activity without an app-owned run", () => {
    const native = {
      ...child("native", "parent", false),
      source: { status: "running", activityRunStatus: null } as EnvironmentThreadShell["source"],
    };
    const counts = countRunningWorkspaceSubagents([thread("parent", projectA), native]);
    expect(counts.get("local:parent")).toBe(1);
    const completed = {
      ...native,
      source: { ...native.source, status: "completed" },
    } as EnvironmentThreadShell;
    expect(countRunningWorkspaceSubagents([completed]).size).toBe(0);
    const awaitedTask = { taskId: "loop", description: "wait", kind: "command" } as const;
    const held = {
      ...completed,
      runtime: { status: "idle" } as EnvironmentThreadShell["runtime"],
      pendingBackgroundTasks: [{ ...awaitedTask, awaited: true }],
    } as EnvironmentThreadShell;
    expect(
      countRunningWorkspaceSubagents([thread("parent", projectA), held]).get("local:parent"),
    ).toBe(1);
    const devServer = { ...held, pendingBackgroundTasks: [awaitedTask] } as EnvironmentThreadShell;
    expect(countRunningWorkspaceSubagents([devServer]).size).toBe(0);
  });

  it("includes remote delegated work and its nested agents under the scoped parent", () => {
    const remote = {
      ...thread("agent", projectA),
      environmentId: EnvironmentId.make("remote"),
      delegatedFrom: { environmentId, threadId: ThreadId.make("parent"), title: "Parent" },
      lineage: {
        parentEnvironmentId: environmentId,
        parentThreadId: ThreadId.make("parent"),
        relationshipToParent: "subagent" as const,
        rootThreadId: ThreadId.make("agent"),
      },
      runtime: { status: "running" } as EnvironmentThreadShell["runtime"],
    };
    expect(
      buildWorkspaceThreadPickerItems({
        threads: [remote],
        projects: [
          {
            ...projects[0]!,
            memberProjectRefs: [{ environmentId: remote.environmentId, projectId: projectA }],
          },
        ],
        paneTargets: [],
      }),
    ).toEqual([]);
    // Launched delegates have root lineage; they stay hidden while the parent's machine is offline.
    const launched = {
      ...remote,
      lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: remote.id },
    };
    expect(
      buildWorkspaceThreadPickerItems({
        threads: [launched],
        projects: [
          {
            ...projects[0]!,
            memberProjectRefs: [{ environmentId: remote.environmentId, projectId: projectA }],
          },
        ],
        paneTargets: [],
      }),
    ).toEqual([]);
    const nested = {
      ...child("nested", "agent"),
      environmentId: remote.environmentId,
    };
    const threads = [thread("parent", projectA), thread("agent", projectA), remote, nested];
    const agents = runningWorkspaceSubagentsByParent(threads);
    expect(agents.get("local:parent")).toEqual([remote, nested]);
    expect(agents.get("remote:agent")).toEqual([nested]);
    expect(agents.has("local:agent")).toBe(false);
    expect(countRunningWorkspaceSubagents(threads).get("local:parent")).toBe(2);
    expect(
      buildWorkspaceThreadPickerItems({
        threads,
        projects: [
          {
            ...projects[0]!,
            memberProjectRefs: [
              ...projects[0]!.memberProjectRefs,
              { environmentId: remote.environmentId, projectId: projectA },
            ],
          },
          projects[1]!,
        ],
        paneTargets: [],
      }).find(
        (item) =>
          item.threadRef.threadId === remote.id &&
          item.threadRef.environmentId === remote.environmentId,
      ),
    ).toBeUndefined();
    expect(
      countRunningWorkspaceSubagents([thread("parent", projectA), { ...remote, runtime: null }])
        .size,
    ).toBe(0);
  });

  it("keeps remote work available without its shell and deduplicates connected or queued children", () => {
    const remote = {
      ...child("remote", "parent"),
      environmentId: EnvironmentId.make("remote"),
      providerInstanceId: ProviderInstanceId.make("codex"),
    };
    const task = {
      status: "running",
      title: "Remote work",
      providerInstanceId: remote.providerInstanceId,
      remoteChild: { environmentId: remote.environmentId, threadId: remote.id },
    } as OrchestrationV2Subagent;
    expect(mergeWorkspaceRunningSubagents([], [task, task])).toEqual([
      {
        id: remote.id,
        environmentId: remote.environmentId,
        title: task.title,
        providerInstanceId: remote.providerInstanceId,
      },
    ]);
    expect(mergeWorkspaceRunningSubagents([remote], [task])).toEqual([
      {
        id: remote.id,
        environmentId: remote.environmentId,
        title: remote.title,
        providerInstanceId: remote.providerInstanceId,
      },
    ]);
    expect(mergeWorkspaceRunningSubagents([], [task], () => remote)).toEqual([]);
    expect(mergeWorkspaceRunningSubagents([], [{ ...task, status: "completed" }])).toEqual([]);
  });

  it("only notifies the pane that owns a changed running subagent", () => {
    const parentA = thread("parent-a", projectA);
    const parentB = thread("parent-b", projectA);
    const childA = child("child-a", parentA.id);
    const childB = child("child-b", parentB.id);
    const threads = Atom.make<readonly EnvironmentThreadShell[]>([
      parentA,
      parentB,
      childA,
      childB,
    ]);
    const remoteSubagents = Atom.make<readonly OrchestrationV2Subagent[]>([]);
    const paneAgents = createWorkspaceRunningSubagentsAtomFamily({
      threads,
      remoteSubagents: () => remoteSubagents,
    });
    const atomA = paneAgents(scopeThreadRef(environmentId, parentA.id));
    const atomB = paneAgents(scopeThreadRef(environmentId, parentB.id));
    const registry = AtomRegistry.make();
    const notifyA = vi.fn();
    const notifyB = vi.fn();
    try {
      registry.subscribe(atomA, notifyA);
      registry.subscribe(atomB, notifyB);
      registry.set(threads, [parentA, parentB, { ...childA, updatedAt: "2026-09-05" }, childB]);
      expect(notifyA).not.toHaveBeenCalled();
      expect(notifyB).not.toHaveBeenCalled();

      registry.set(threads, [parentA, parentB, childA, { ...childB, title: "New title" }]);
      expect(notifyA).not.toHaveBeenCalled();
      expect(notifyB).toHaveBeenCalledExactlyOnceWith([
        expect.objectContaining({ id: childB.id, title: "New title" }),
      ]);
    } finally {
      registry.dispose();
    }
  });
});
