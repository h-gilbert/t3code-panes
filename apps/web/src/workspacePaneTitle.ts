import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef, ScopedThreadRef } from "@t3tools/contracts/environment";

interface ThreadTitleSource {
  readonly title: string;
}

interface WorkspaceDraftThreadIdentity {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly promotedTo?: ScopedThreadRef | null;
}

interface WorkspacePaneProjectCandidate {
  readonly projectKey: string;
  readonly memberProjectRefs: ReadonlyArray<ScopedProjectRef>;
}

export function resolveWorkspacePaneHeaderProject<
  TProject extends WorkspacePaneProjectCandidate,
>(input: {
  readonly projects: ReadonlyArray<TProject>;
  readonly selectedProjectKey: string | null;
  readonly targetProjectRef: ScopedProjectRef | null;
}): TProject | null {
  if (input.targetProjectRef !== null) {
    const matched = input.projects.find((project) =>
      project.memberProjectRefs.some(
        (member) =>
          member.environmentId === input.targetProjectRef!.environmentId &&
          member.projectId === input.targetProjectRef!.projectId,
      ),
    );
    if (matched) return matched;
  }
  if (input.selectedProjectKey === null) return null;
  return input.projects.find((project) => project.projectKey === input.selectedProjectKey) ?? null;
}

export function resolveWorkspacePaneThreadTitle(
  detail: ThreadTitleSource | null,
  shell: ThreadTitleSource | null,
): string | null {
  return shell?.title ?? detail?.title ?? null;
}

/** Resolve a draft's materialized server thread as soon as it appears in the shell index. */
export function resolveWorkspaceDraftThreadRef(
  draft: WorkspaceDraftThreadIdentity | null,
  threadRefs: ReadonlyArray<ScopedThreadRef>,
): ScopedThreadRef | null {
  if (!draft) return null;
  if (draft.promotedTo) return draft.promotedTo;

  return (
    threadRefs.find(
      (ref) => ref.environmentId === draft.environmentId && ref.threadId === draft.threadId,
    ) ?? null
  );
}
