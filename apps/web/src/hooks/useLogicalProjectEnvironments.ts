import { availableScratchWorkspaceRoot } from "@t3tools/client-runtime/operations/projects";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { resolveEnvironmentMachineKind } from "@t3tools/contracts/server";

import type { EnvironmentOption } from "../components/BranchToolbar.logic";
import {
  deriveLogicalProjectKeyFromSettings,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import { useProjectsSelector } from "../state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "../state/environments";
import { useClientSettings } from "./useSettings";

export function useLogicalProjectEnvironments(
  activeProject: EnvironmentProject | null,
  scratchDraft: boolean,
): readonly EnvironmentOption[] {
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const projectGroupingSettings = useClientSettings(selectProjectGroupingSettings);
  const projectRefs = useProjectsSelector((projects) => {
    if (scratchDraft) {
      return environments.flatMap(({ environmentId, connection, serverConfig }) => {
        const scratchRoot = availableScratchWorkspaceRoot(connection.phase, serverConfig);
        const project = projects.find(
          (p) => p.environmentId === environmentId && isScratchProject(p, scratchRoot),
        );
        return project ? [{ environmentId, id: project.id }] : [];
      });
    }
    if (!activeProject) return [];
    const logicalKey = deriveLogicalProjectKeyFromSettings(activeProject, projectGroupingSettings);
    const seen = new Set<EnvironmentId>();
    return projects.flatMap((p) => {
      if (seen.has(p.environmentId)) return [];
      if (deriveLogicalProjectKeyFromSettings(p, projectGroupingSettings) !== logicalKey) return [];
      seen.add(p.environmentId);
      return [{ environmentId: p.environmentId, id: p.id }];
    });
  });

  if (!activeProject && !scratchDraft) return [];
  const environmentById = new Map(
    environments.map((environment) => [environment.environmentId, environment]),
  );
  const envs: EnvironmentOption[] = [];
  const pushEnvironment = (
    environmentId: EnvironmentId,
    projectId: ProjectId | null,
    disabledReason?: string,
  ) => {
    const environment = environmentById.get(environmentId) ?? null;
    envs.push({
      environmentId,
      projectId,
      ...(disabledReason ? { disabledReason } : {}),
      label: environment?.label ?? environmentId,
      isPrimary: environmentId === primaryEnvironmentId,
      pinned: environment?.pinned === true,
      machine: resolveEnvironmentMachineKind(environment?.serverConfig ?? null),
    });
  };
  if (scratchDraft) {
    for (const environment of environments) {
      const scratchRoot = availableScratchWorkspaceRoot(
        environment.connection.phase,
        environment.serverConfig,
      );
      const scratchProject =
        environment.environmentId === activeProject?.environmentId
          ? activeProject
          : projectRefs.find((ref) => ref.environmentId === environment.environmentId);
      pushEnvironment(
        environment.environmentId,
        scratchProject?.id ?? null,
        environment.connection.phase !== "connected"
          ? "Offline"
          : scratchRoot === null
            ? "Unavailable"
            : undefined,
      );
    }
  } else {
    for (const ref of projectRefs) pushEnvironment(ref.environmentId, ref.id);
  }
  envs.sort((a, b) => {
    const aPinned = a.pinned === true;
    const bPinned = b.pinned === true;
    if (aPinned !== bPinned) return aPinned ? -1 : 1;
    if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
    return a.label.localeCompare(b.label) || a.environmentId.localeCompare(b.environmentId);
  });
  return envs;
}
