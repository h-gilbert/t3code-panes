import { CommandId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ProjectTrackedFolder } from "@t3tools/contracts/project";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { PROFILE_PROJECTS_FILE_NAME, ProfileProjectsManifest } from "./ProfilePolicyWriter.ts";

const decodeManifest = Schema.decodeUnknownOption(Schema.fromJsonString(ProfileProjectsManifest));

/**
 * Reconciles a managed profile's assigned projects from `<stateDir>/profile-projects.json` on startup.
 * Keeps existing projects (and their threads) when their `workspaceRoot` remains assigned.
 */
export const syncManagedProfileProjects = Effect.fn("ProfileProjectsSync.sync")(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const projects = yield* ProjectService.ProjectService;

  const manifestPath = path.join(config.stateDir, PROFILE_PROJECTS_FILE_NAME);
  const exists = yield* fs.exists(manifestPath).pipe(Effect.orElseSucceed(() => false));
  if (!exists) return;

  const raw = yield* fs.readFileString(manifestPath).pipe(Effect.orElseSucceed(() => ""));
  const decoded = decodeManifest(raw);
  if (decoded._tag === "None") {
    yield* Effect.logWarning("Ignoring malformed profile-projects manifest.", {
      path: manifestPath,
    });
    return;
  }

  const desired = decoded.value.projects;
  const snapshot = yield* projects.snapshot;
  const activeExisting = snapshot.projects.filter((project) => project.deletedAt === null);
  const existingByRoot = new Map(
    activeExisting.map((project) => [path.resolve(project.workspaceRoot), project]),
  );
  const desiredRoots = new Set(desired.map((entry) => path.resolve(entry.workspaceRoot)));

  for (const entry of desired) {
    const resolvedRoot = path.resolve(entry.workspaceRoot);
    const trackedFolders: ReadonlyArray<ProjectTrackedFolder> | undefined =
      entry.trackedFolderPaths === undefined
        ? undefined
        : entry.trackedFolderPaths.map((folderPath) => ({
            path: path.resolve(folderPath),
            name: path.basename(folderPath) || folderPath,
            discovered: false,
          }));
    const existing = existingByRoot.get(resolvedRoot);
    if (existing === undefined) {
      yield* projects
        .create({
          commandId: CommandId.make(`profile-sync:create:${yield* random.uuidV4()}`),
          projectId: ProjectId.make(yield* random.uuidV4()),
          title: entry.title,
          workspaceRoot: resolvedRoot,
          ...(trackedFolders === undefined ? {} : { trackedFolders }),
        })
        .pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Failed to create profile-assigned project during startup sync.", {
              workspaceRoot: resolvedRoot,
              cause,
            }),
          ),
        );
    } else {
      const needsTitleUpdate = existing.title !== entry.title;
      const existingFolderPaths = new Set(
        (existing.trackedFolders ?? []).map((folder) => path.resolve(folder.path)),
      );
      const desiredFolderPaths =
        trackedFolders === undefined
          ? undefined
          : new Set(trackedFolders.map((folder) => path.resolve(folder.path)));
      const needsFolderUpdate =
        desiredFolderPaths !== undefined &&
        (existingFolderPaths.size !== desiredFolderPaths.size ||
          [...desiredFolderPaths].some((folderPath) => !existingFolderPaths.has(folderPath)));
      if (needsTitleUpdate || needsFolderUpdate) {
        yield* projects
          .update({
            commandId: CommandId.make(`profile-sync:update:${yield* random.uuidV4()}`),
            projectId: existing.id,
            ...(needsTitleUpdate ? { title: entry.title } : {}),
            ...(needsFolderUpdate && trackedFolders !== undefined ? { trackedFolders } : {}),
          })
          .pipe(
            Effect.catch((cause) =>
              Effect.logWarning("Failed to update profile-assigned project during startup sync.", {
                projectId: existing.id,
                cause,
              }),
            ),
          );
      }
    }
  }

  for (const existing of activeExisting) {
    const resolvedRoot = path.resolve(existing.workspaceRoot);
    if (desiredRoots.has(resolvedRoot)) continue;
    yield* projects
      .delete({
        commandId: CommandId.make(`profile-sync:delete:${yield* random.uuidV4()}`),
        projectId: existing.id,
        force: true,
      })
      .pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Failed to remove unassigned profile project during startup sync.", {
            projectId: existing.id,
            cause,
          }),
        ),
      );
  }
});
