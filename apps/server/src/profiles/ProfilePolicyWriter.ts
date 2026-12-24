import type { ManagedPolicyDocument, ManagedPolicySetting } from "@t3tools/contracts/managedPolicy";
import type { ProfileConfig } from "@t3tools/contracts/profiles";
import { ProfileProjectAssignment } from "@t3tools/contracts/profiles";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { PROFILE_POLICY_FILE_NAME } from "../policy/ManagedPolicy.ts";

export const PROFILE_PROJECTS_FILE_NAME = "profile-projects.json";

export const ProfileProjectsManifest = Schema.Struct({
  version: Schema.Literal(1),
  projects: Schema.Array(ProfileProjectAssignment),
});
export type ProfileProjectsManifest = typeof ProfileProjectsManifest.Type;

const encodePolicyJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown, { space: 2 }));
const encodeProjectsManifestJson = Schema.encodeSync(
  Schema.fromJsonString(ProfileProjectsManifest, { space: 2 }),
);

export class ProfilePolicyWriteError extends Schema.TaggedError<ProfilePolicyWriteError>()(
  "ProfilePolicyWriteError",
  {
    profileId: Schema.String,
    path: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to write managed profile files for '${this.profileId}'.`;
  }
}

export function buildProfilePolicyDocument(input: {
  readonly profile: ProfileConfig;
  readonly hostEnvironmentId: string;
  readonly hostOrganizationLabel: string;
}): ManagedPolicyDocument {
  const { profile, hostEnvironmentId, hostOrganizationLabel } = input;
  const settings: Record<string, ManagedPolicySetting> = {
    browserHostEnvironmentId: {
      value: profile.browserMode === "desktop-isolated" ? hostEnvironmentId : null,
      locked: true,
    },
    browserHostPartitionIsolation: {
      value: "environment",
      locked: true,
    },
    defaultThreadEnvMode: {
      value: profile.defaultThreadEnvMode,
      locked: false,
    },
    profileInstructions: {
      value: profile.instructions,
      locked: true,
    },
  };
  if (profile.defaultModelSelection !== null) {
    settings.defaultModelSelection = {
      value: profile.defaultModelSelection,
      locked: false,
    };
  }
  const allowedDrivers =
    profile.allowedDrivers.length > 0
      ? ([profile.allowedDrivers[0]!, ...profile.allowedDrivers.slice(1)] as [
          (typeof profile.allowedDrivers)[number],
          ...(typeof profile.allowedDrivers)[number][],
        ])
      : undefined;

  return {
    schemaVersion: 1,
    organization: hostOrganizationLabel,
    settings,
    limits: {
      ...(profile.maxRuntimeMode === null ? {} : { maxRuntimeMode: profile.maxRuntimeMode }),
      browserCookieImport: false,
      projectsLocked: profile.projectsLocked,
      profiles: false,
      ...(allowedDrivers === undefined ? {} : { providers: { allowedDrivers } }),
      updates: { mode: "off" },
    },
  };
}

export const writeProfileManagedFiles = Effect.fn("ProfilePolicyWriter.write")(function* (input: {
  readonly profile: ProfileConfig;
  readonly hostEnvironmentId: string;
  readonly hostOrganizationLabel: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const stateDir = path.join(input.profile.baseDir, "userdata");
  const policyPath = path.join(stateDir, PROFILE_POLICY_FILE_NAME);
  const projectsPath = path.join(stateDir, PROFILE_PROJECTS_FILE_NAME);

  yield* fs.makeDirectory(stateDir, { recursive: true }).pipe(
    Effect.mapError(
      (cause) =>
        new ProfilePolicyWriteError({
          profileId: input.profile.id,
          path: stateDir,
          cause,
        }),
    ),
  );

  const policy = buildProfilePolicyDocument(input);
  const policyText = `${encodePolicyJson(policy)}\n`;
  yield* writeFileStringAtomically({ filePath: policyPath, contents: policyText }).pipe(
    Effect.mapError(
      (cause) =>
        new ProfilePolicyWriteError({
          profileId: input.profile.id,
          path: policyPath,
          cause,
        }),
    ),
  );

  const manifest: ProfileProjectsManifest = {
    version: 1,
    projects: input.profile.projects,
  };
  const projectsText = `${encodeProjectsManifestJson(manifest)}\n`;
  yield* writeFileStringAtomically({ filePath: projectsPath, contents: projectsText }).pipe(
    Effect.mapError(
      (cause) =>
        new ProfilePolicyWriteError({
          profileId: input.profile.id,
          path: projectsPath,
          cause,
        }),
    ),
  );
});
