import { resolveThreadListStatus as resolveSidebarThreadStatus } from "@t3tools/client-runtime/state/thread-status";
import { sortActiveThreadsByOrderKey as sortThreadsForSidebar } from "@t3tools/client-runtime/state/thread-sort";
import {
  scopedProjectKey,
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { parseThreadKey, threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2Subagent } from "@t3tools/contracts/orchestrationV2";
import type { ProfileSummary } from "@t3tools/contracts/profiles";
import type { ScopedProjectRef, ScopedThreadRef } from "@t3tools/contracts/environment";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as Equal from "effect/Equal";
import * as Atom from "effect/reactivity/Atom";
import { msg } from "gt-react";

import { mSource as m } from "gt-react";

import { isSidebarHiddenThread } from "./components/Sidebar.logic";
import type { WorkspacePaneTarget } from "./workspacePaneStore";

export interface WorkspaceThreadPickerProject {
  readonly projectKey: string;
  readonly displayName: string;
  readonly memberProjectRefs: readonly ReturnType<typeof scopeProjectRef>[];
}

export interface WorkspaceThreadPickerProfileProject {
  readonly projectRef: ScopedProjectRef;
  readonly title: string;
  readonly workspaceRoot: string;
  readonly isScratch: boolean;
}

export interface WorkspaceThreadPickerProfile {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly projects?: readonly WorkspaceThreadPickerProfileProject[];
}

/**
 * Resolves connected collaborator profile environments for the pane browser's separate Profiles
 * section, combining host-managed profiles with any connected remote whose managed policy marks it
 * as a profile environment.
 */
export function resolveWorkspaceProfileEnvironments(input: {
  readonly primaryEnvironmentId: EnvironmentId | null;
  readonly managedProfiles: readonly ProfileSummary[];
  readonly serverConfigs: ReadonlyMap<
    EnvironmentId,
    {
      readonly environment: { readonly label: string };
      readonly managedPolicy?:
        | { readonly limits?: { readonly profiles?: boolean | undefined } | undefined }
        | undefined;
    }
  >;
  readonly environmentLabels?: ReadonlyMap<EnvironmentId, string>;
  readonly projects?: readonly {
    readonly id: ProjectId;
    readonly environmentId: EnvironmentId;
    readonly title: string;
    readonly workspaceRoot: string;
    readonly isScratch?: boolean | undefined;
    readonly archivedAt?: string | null | undefined;
  }[];
}): readonly WorkspaceThreadPickerProfile[] {
  const projectsByEnvironment = new Map<EnvironmentId, WorkspaceThreadPickerProfileProject[]>();
  for (const project of input.projects ?? []) {
    if (project.archivedAt != null) continue;
    const list = projectsByEnvironment.get(project.environmentId) ?? [];
    list.push({
      projectRef: scopeProjectRef(project.environmentId, project.id),
      title: project.title,
      workspaceRoot: project.workspaceRoot,
      isScratch: project.isScratch === true,
    });
    projectsByEnvironment.set(project.environmentId, list);
  }
  const sortProjects = (environmentId: EnvironmentId) =>
    (projectsByEnvironment.get(environmentId) ?? []).toSorted((left, right) => {
      if (left.isScratch !== right.isScratch) return left.isScratch ? 1 : -1;
      return left.title.localeCompare(right.title);
    });

  const byEnvironmentId = new Map<EnvironmentId, WorkspaceThreadPickerProfile>();
  for (const profile of input.managedProfiles) {
    const environmentId = profile.environmentId;
    if (
      environmentId === null ||
      environmentId === input.primaryEnvironmentId ||
      !input.serverConfigs.has(environmentId)
    ) {
      continue;
    }
    const profileProjects = sortProjects(environmentId);
    byEnvironmentId.set(environmentId, {
      environmentId,
      label: profile.config.label,
      ...(profileProjects.length > 0 ? { projects: profileProjects } : {}),
    });
  }
  // Only separate remote managed-profile environments when this workspace also has
  // admin-managed profiles or its own non-profile projects/remotes; otherwise the
  // collaborator's remote profile is their main workspace and belongs in All threads.
  const hasNonProfileRemote = Array.from(input.serverConfigs.entries()).some(
    ([environmentId, config]) =>
      environmentId !== input.primaryEnvironmentId &&
      !byEnvironmentId.has(environmentId) &&
      config.managedPolicy?.limits?.profiles !== false,
  );
  const hasNonProfileProject = (input.projects ?? []).some((project) => {
    if (project.archivedAt != null || project.isScratch === true) return false;
    if (byEnvironmentId.has(project.environmentId)) return false;
    return (
      input.serverConfigs.get(project.environmentId)?.managedPolicy?.limits?.profiles !== false
    );
  });
  const separateRemoteProfiles =
    byEnvironmentId.size > 0 || hasNonProfileRemote || hasNonProfileProject;

  const extra: WorkspaceThreadPickerProfile[] = [];
  if (separateRemoteProfiles) {
    for (const [environmentId, config] of input.serverConfigs) {
      if (environmentId === input.primaryEnvironmentId || byEnvironmentId.has(environmentId)) {
        continue;
      }
      if (config.managedPolicy?.limits?.profiles === false) {
        const profileProjects = sortProjects(environmentId);
        extra.push({
          environmentId,
          label: input.environmentLabels?.get(environmentId) ?? config.environment.label,
          ...(profileProjects.length > 0 ? { projects: profileProjects } : {}),
        });
      }
    }
  }
  extra.sort((left, right) => left.label.localeCompare(right.label));
  return [...byEnvironmentId.values(), ...extra];
}

export function isProfileOnlyWorkspaceProject(
  project: Pick<WorkspaceThreadPickerProject, "memberProjectRefs">,
  profileEnvironmentIds: ReadonlySet<EnvironmentId>,
): boolean {
  return (
    profileEnvironmentIds.size > 0 &&
    project.memberProjectRefs.length > 0 &&
    project.memberProjectRefs.every((ref) => profileEnvironmentIds.has(ref.environmentId))
  );
}

export interface WorkspaceThreadPickerItem {
  readonly threadRef: ReturnType<typeof scopeThreadRef>;
  readonly title: string;
  readonly projectKey: string;
  readonly projectName: string;
  readonly status: "open" | "settled";
  readonly scheduled: boolean;
  readonly runningSubagentCount: number;
  readonly paneIndex: number | null;
  readonly openInOtherWindow?: boolean;
  readonly environmentLabel: string;
  readonly updatedAt: string;
  readonly activity: ReturnType<typeof resolveSidebarThreadStatus>;
}

export type WorkspaceRunningSubagent = Pick<
  EnvironmentThreadShell,
  "id" | "environmentId" | "title" | "providerInstanceId"
>;

export function mergeWorkspaceRunningSubagents(
  threads: readonly EnvironmentThreadShell[],
  tasks: readonly OrchestrationV2Subagent[],
  findKnownThread?: (key: string) => EnvironmentThreadShell | undefined,
): readonly WorkspaceRunningSubagent[] {
  const agents = new Map<string, WorkspaceRunningSubagent>(
    threads.map((thread) => [
      scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
      {
        id: thread.id,
        environmentId: thread.environmentId,
        title: thread.title,
        providerInstanceId: thread.runtime?.providerInstanceId ?? thread.providerInstanceId,
      },
    ]),
  );
  for (const task of tasks) {
    if (task.remoteChild === undefined || (task.status !== "running" && task.status !== "waiting"))
      continue;
    const ref = task.remoteChild;
    const key = scopedThreadKey(ref);
    if (agents.has(key)) continue;
    const shell = findKnownThread?.(key);
    if (shell !== undefined && (ref.runId === undefined || shell.latestRun?.runId === ref.runId))
      continue;
    agents.set(key, {
      environmentId: ref.environmentId,
      id: ref.threadId,
      title: task.title ?? m(msg("Subagent")),
      providerInstanceId: task.providerInstanceId,
    });
  }
  return [...agents.values()];
}

export function createWorkspaceRunningSubagentsAtomFamily(input: {
  readonly threads: Atom.Atom<readonly EnvironmentThreadShell[]>;
  readonly remoteSubagents: (ref: ScopedThreadRef) => Atom.Atom<readonly OrchestrationV2Subagent[]>;
}) {
  const threadIndex = Atom.map(input.threads, (threads) => ({
    known: new Map(
      threads.map((thread) => [
        scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
        thread,
      ]),
    ),
    running: runningWorkspaceSubagentsByParent(threads),
  }));
  const byThread = Atom.family((key: string) => {
    const ref = parseThreadKey(key);
    const parentKey = scopedThreadKey(ref);
    const remoteSubagents = input.remoteSubagents(ref);
    return Atom.make((get) => {
      const { known, running } = get(threadIndex);
      return mergeWorkspaceRunningSubagents(
        running.get(parentKey) ?? [],
        get(remoteSubagents),
        (childKey) => known.get(childKey),
      );
    }).pipe(Atom.setIdleTTL(0), Atom.withEquality(Equal.equals));
  });
  return (ref: ScopedThreadRef) => byThread(threadKey(ref));
}

export function buildWorkspaceThreadPickerItems(input: {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly projects: readonly WorkspaceThreadPickerProject[];
  readonly paneTargets: readonly (WorkspacePaneTarget | null)[];
  readonly otherWindowOpenThreadKeys?: ReadonlySet<string>;
  readonly settledThreadKeys?: ReadonlySet<string>;
  readonly scheduledThreadKeys?: ReadonlySet<string>;
  readonly environmentLabels?: ReadonlyMap<string, string>;
}): WorkspaceThreadPickerItem[] {
  const paneByThread = new Map<string, number>();
  input.paneTargets.forEach((target, index) => {
    if (target && "threadId" in target && !paneByThread.has(scopedThreadKey(target))) {
      paneByThread.set(scopedThreadKey(target), index);
    }
  });
  const projectByRef = new Map(
    input.projects.flatMap((project) =>
      project.memberProjectRefs.map(
        (projectRef) => [scopedProjectKey(projectRef), project] as const,
      ),
    ),
  );

  const runningCounts = countRunningWorkspaceSubagents(input.threads);
  return sortThreadsForSidebar(
    input.threads.filter((thread) => {
      if (
        thread.archivedAt !== null ||
        thread.deletedAt != null ||
        isSidebarHiddenThread(thread) ||
        thread.delegatedFrom != null
      )
        return false;
      return projectByRef.has(
        scopedProjectKey(scopeProjectRef(thread.environmentId, thread.projectId)),
      );
    }),
  ).flatMap((thread) => {
    const project = projectByRef.get(
      scopedProjectKey(scopeProjectRef(thread.environmentId, thread.projectId)),
    );
    if (!project) return [];
    const threadKey = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
    const paneIndex = paneByThread.get(threadKey) ?? null;
    const openInOtherWindow =
      paneIndex === null && (input.otherWindowOpenThreadKeys?.has(threadKey) ?? false);
    const status = input.settledThreadKeys?.has(threadKey) ? "settled" : "open";
    if (status === "open" && (paneIndex !== null || openInOtherWindow)) return [];
    return [
      {
        threadRef: scopeThreadRef(thread.environmentId, thread.id),
        title: thread.title,
        paneIndex,
        ...(openInOtherWindow ? { openInOtherWindow: true } : {}),
        environmentLabel:
          input.environmentLabels?.get(thread.environmentId) ?? thread.environmentId,
        updatedAt: thread.updatedAt ?? thread.createdAt,
        activity: resolveSidebarThreadStatus(thread),
        runningSubagentCount:
          runningCounts.get(scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))) ?? 0,
        projectKey: project.projectKey,
        projectName: project.displayName,
        status,
        scheduled:
          thread.scheduled === true || (input.scheduledThreadKeys?.has(threadKey) ?? false),
      },
    ];
  });
}

export function filterWorkspaceThreadPickerItems(
  items: readonly WorkspaceThreadPickerItem[],
  filter: {
    readonly projectKey: string | null;
    readonly status: "all" | "open" | "settled";
    readonly query: string;
    readonly scheduled?: boolean;
    readonly profileEnvironmentId?: EnvironmentId | null;
    readonly excludedEnvironmentIds?: ReadonlySet<EnvironmentId>;
  },
) {
  const wantProfileId = filter.profileEnvironmentId ?? null;
  const wantScheduled = filter.scheduled ?? false;
  const terms = filter.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((item) => {
    if (wantProfileId !== null) {
      if (item.threadRef.environmentId !== wantProfileId) return false;
    } else {
      if (filter.excludedEnvironmentIds?.has(item.threadRef.environmentId)) return false;
      if (item.scheduled !== wantScheduled) return false;
      if (!wantScheduled && filter.projectKey !== null && item.projectKey !== filter.projectKey)
        return false;
    }
    if (filter.status !== "all" && item.status !== filter.status) return false;
    const text = `${item.title} ${item.projectName} ${item.environmentLabel}`.toLowerCase();
    return terms.every((term) => text.includes(term));
  });
}

/** Counts active descendants under each ancestor using environment-scoped shell identities. */
export function countRunningWorkspaceSubagents(
  threads: readonly EnvironmentThreadShell[],
): ReadonlyMap<string, number> {
  return new Map(
    Array.from(runningWorkspaceSubagentsByParent(threads), ([key, agents]) => [key, agents.length]),
  );
}

/** Running descendants shown by each pane's agent picker, including nested agents. */
export function runningWorkspaceSubagentsByParent(
  threads: readonly EnvironmentThreadShell[],
): ReadonlyMap<string, readonly EnvironmentThreadShell[]> {
  const byKey = new Map(
    threads.map((thread) => [
      scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
      thread,
    ]),
  );
  const agentsByParent = new Map<string, EnvironmentThreadShell[]>();
  for (const thread of threads) {
    if (
      thread.archivedAt !== null ||
      (!isSidebarHiddenThread(thread) && thread.delegatedFrom == null) ||
      (!["preparing", "queued", "starting", "running", "waiting"].includes(
        thread.source?.activityRunStatus ?? thread.source?.status ?? thread.runtime?.status ?? "",
      ) &&
        // A child whose turn ended but who waits on its background work is still running.
        !backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? []))
    )
      continue;
    const seen = new Set([scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))]);
    let child: EnvironmentThreadShell | undefined = thread;
    while (child !== undefined) {
      const parent =
        child.lineage.relationshipToParent === "subagent" && child.lineage.parentThreadId
          ? scopeThreadRef(
              child.lineage.parentEnvironmentId ?? child.environmentId,
              child.lineage.parentThreadId,
            )
          : child.delegatedFrom;
      if (parent == null) break;
      const parentKey = scopedThreadKey(parent);
      if (seen.has(parentKey)) break;
      seen.add(parentKey);
      const agents = agentsByParent.get(parentKey);
      if (agents) agents.push(thread);
      else agentsByParent.set(parentKey, [thread]);
      child = byKey.get(parentKey);
    }
  }
  return agentsByParent;
}
