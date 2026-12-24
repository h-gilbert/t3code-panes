// oxlint-disable effecttsgo/node-builtin-import -- Uses Node crypto/os for UUIDs and home path expansion.
import * as NodeCrypto from "node:crypto";
import * as NodeOS from "node:os";

import { IsoDateTime } from "@t3tools/contracts/baseSchemas";
import type {
  ProfileAdoptInput,
  ProfileCreateInput,
  ProfileProjectAssignment,
  ProfileUpdatePatch,
} from "@t3tools/contracts/profiles";
import { ProfileConfig, ProfileId, ProfileSlug } from "@t3tools/contracts/profiles";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";

const PROFILES_FILE_NAME = "profiles.json";

const ProfilesDocument = Schema.Struct({
  version: Schema.Literal(1),
  profiles: Schema.Array(ProfileConfig),
});
type ProfilesDocument = typeof ProfilesDocument.Type;

const decodeProfilesJson = Schema.decodeUnknownOption(Schema.fromJsonString(ProfilesDocument));
const encodeProfilesJson = Schema.encodeSync(Schema.fromJsonString(ProfilesDocument, { space: 2 }));
const isValidSlug = Schema.is(ProfileSlug);

export class ProfileStoreError extends Schema.TaggedError<ProfileStoreError>()(
  "ProfileStoreError",
  {
    operation: Schema.String,
    reason: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.reason;
  }
}

export class ProfileNotFoundError extends Schema.TaggedError<ProfileNotFoundError>()(
  "ProfileNotFoundError",
  {
    id: ProfileId,
  },
) {
  override get message(): string {
    return `Profile '${this.id}' was not found.`;
  }
}

export type ProfileStoreFailure = ProfileStoreError | ProfileNotFoundError;

export function slugifyProfileLabel(label: string): ProfileSlug {
  const cleaned = label
    .trim()
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "")
    .slice(0, 32)
    .replaceAll(/-+$/g, "");
  const candidate = cleaned.length > 0 && isValidSlug(cleaned) ? cleaned : "profile";
  return candidate as ProfileSlug;
}

export function allocateProfilePort(
  existingPorts: ReadonlySet<number>,
  hostPort: number,
): number | undefined {
  for (let candidate = Math.max(hostPort + 1, 3774); candidate <= 65535; candidate += 1) {
    if (!existingPorts.has(candidate) && candidate !== hostPort) {
      return candidate;
    }
  }
  return undefined;
}

function expandHomePath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed === "~") return NodeOS.homedir();
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return `${NodeOS.homedir()}${trimmed.slice(1)}`;
  }
  return trimmed;
}

export class ProfileStore extends Context.Service<
  ProfileStore,
  {
    readonly list: Effect.Effect<ReadonlyArray<ProfileConfig>, ProfileStoreError>;
    readonly get: (id: ProfileId) => Effect.Effect<ProfileConfig, ProfileStoreFailure>;
    readonly create: (input: ProfileCreateInput) => Effect.Effect<ProfileConfig, ProfileStoreError>;
    readonly adopt: (
      input: ProfileAdoptInput,
      discovered?: {
        readonly port?: number;
        readonly label?: string;
        readonly projects?: ReadonlyArray<ProfileProjectAssignment>;
        readonly instructions?: string;
      },
    ) => Effect.Effect<ProfileConfig, ProfileStoreError>;
    readonly update: (
      id: ProfileId,
      patch: ProfileUpdatePatch,
    ) => Effect.Effect<ProfileConfig, ProfileStoreFailure>;
    readonly remove: (
      id: ProfileId,
      options?: { readonly removeData?: boolean },
    ) => Effect.Effect<ProfileConfig, ProfileStoreFailure>;
  }
>()("t3/profiles/ProfileStore") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const lock = yield* Semaphore.make(1);
  const storePath = path.join(config.stateDir, PROFILES_FILE_NAME);
  const resolvedHostBaseDir = path.resolve(config.baseDir);

  const readDocument = Effect.fn("ProfileStore.readDocument")(function* () {
    const exists = yield* fs.exists(storePath).pipe(
      Effect.mapError(
        (cause) =>
          new ProfileStoreError({
            operation: "read",
            reason: "Could not check the profiles store file.",
            cause,
          }),
      ),
    );
    if (!exists) {
      return { version: 1, profiles: [] } satisfies ProfilesDocument;
    }
    const raw = yield* fs.readFileString(storePath).pipe(
      Effect.mapError(
        (cause) =>
          new ProfileStoreError({
            operation: "read",
            reason: "Could not read the profiles store file.",
            cause,
          }),
      ),
    );
    const decoded = decodeProfilesJson(raw);
    if (decoded._tag === "None") {
      return yield* new ProfileStoreError({
        operation: "read",
        reason: "The profiles store file is malformed.",
      });
    }
    return decoded.value;
  });

  const writeDocument = Effect.fn("ProfileStore.writeDocument")(function* (
    document: ProfilesDocument,
  ) {
    yield* fs.makeDirectory(config.stateDir, { recursive: true }).pipe(
      Effect.mapError(
        (cause) =>
          new ProfileStoreError({
            operation: "write",
            reason: "Could not create the server state directory.",
            cause,
          }),
      ),
    );
    const pretty = `${encodeProfilesJson(document)}\n`;
    yield* writeFileStringAtomically({ filePath: storePath, contents: pretty }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.provideService(HostProcess.Platform, platform),
      Effect.mapError(
        (cause) =>
          new ProfileStoreError({
            operation: "write",
            reason: "Could not save the profiles store file.",
            cause,
          }),
      ),
    );
  });

  const ensureUniqueSlug = (
    profiles: ReadonlyArray<ProfileConfig>,
    baseSlug: ProfileSlug,
    explicit: boolean,
  ): Effect.Effect<ProfileSlug, ProfileStoreError> => {
    const existing = new Set<string>(profiles.map((entry) => entry.slug));
    if (!existing.has(baseSlug)) return Effect.succeed(baseSlug);
    if (explicit) {
      return Effect.fail(
        new ProfileStoreError({
          operation: "validate",
          reason: `A profile with slug '${baseSlug}' already exists.`,
        }),
      );
    }
    for (let suffix = 2; suffix < 1000; suffix += 1) {
      const suffixText = `-${suffix}`;
      const candidate = `${baseSlug.slice(0, 32 - suffixText.length)}${suffixText}`;
      if (!existing.has(candidate) && isValidSlug(candidate)) {
        return Effect.succeed(candidate as ProfileSlug);
      }
    }
    return Effect.fail(
      new ProfileStoreError({
        operation: "validate",
        reason: "Could not allocate a unique profile slug.",
      }),
    );
  };

  const validatePort = (
    profiles: ReadonlyArray<ProfileConfig>,
    port: number,
    ignoreId?: ProfileId,
  ): Effect.Effect<number, ProfileStoreError> => {
    if (port === config.port) {
      return Effect.fail(
        new ProfileStoreError({
          operation: "validate",
          reason: `Port ${port} is already used by the host T3 server.`,
        }),
      );
    }
    const conflict = profiles.find((entry) => entry.id !== ignoreId && entry.port === port);
    if (conflict !== undefined) {
      return Effect.fail(
        new ProfileStoreError({
          operation: "validate",
          reason: `Port ${port} is already assigned to profile '${conflict.label}'.`,
        }),
      );
    }
    return Effect.succeed(port);
  };

  const list = lock.withPermits(1)(
    readDocument().pipe(Effect.map((document) => document.profiles)),
  );

  const get = Effect.fn("ProfileStore.get")(function* (id: ProfileId) {
    const profiles = yield* list;
    const found = profiles.find((entry) => entry.id === id);
    if (found === undefined) {
      return yield* new ProfileNotFoundError({ id });
    }
    return found;
  });

  const create = Effect.fn("ProfileStore.create")(function* (input: ProfileCreateInput) {
    return yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const document = yield* readDocument();
        const slug = yield* ensureUniqueSlug(
          document.profiles,
          input.slug ?? slugifyProfileLabel(input.label),
          input.slug !== undefined,
        );
        const usedPorts = new Set(document.profiles.map((entry) => entry.port));
        const requestedPort = input.port ?? allocateProfilePort(usedPorts, config.port);
        if (requestedPort === undefined) {
          return yield* new ProfileStoreError({
            operation: "create",
            reason: "No available port could be allocated for the profile.",
          });
        }
        const port = yield* validatePort(document.profiles, requestedPort);
        const baseDir = path.resolve(path.join(config.baseDir, "profiles", slug));
        if (
          baseDir === resolvedHostBaseDir ||
          document.profiles.some((entry) => path.resolve(entry.baseDir) === baseDir)
        ) {
          return yield* new ProfileStoreError({
            operation: "create",
            reason: `Directory '${baseDir}' is already in use.`,
          });
        }
        const now = IsoDateTime.make(DateTime.formatIso(yield* DateTime.now));
        const created: ProfileConfig = {
          id: ProfileId.make(NodeCrypto.randomUUID()),
          slug,
          label: input.label,
          baseDir,
          adopted: false,
          port,
          autoStart: input.autoStart ?? true,
          networkMode: input.networkMode ?? "loopback",
          browserMode: input.browserMode ?? "desktop-isolated",
          projectsLocked: input.projectsLocked ?? true,
          projects: input.projects ?? [],
          allowedDrivers: input.allowedDrivers ?? [],
          defaultModelSelection: input.defaultModelSelection ?? null,
          maxRuntimeMode: input.maxRuntimeMode ?? null,
          defaultThreadEnvMode: input.defaultThreadEnvMode ?? "worktree",
          gitIdentity: input.gitIdentity ?? null,
          instructions: input.instructions ?? "",
          createdAt: now,
          updatedAt: now,
        };
        yield* writeDocument({ version: 1, profiles: [...document.profiles, created] });
        return created;
      }),
    );
  });

  const adopt = Effect.fn("ProfileStore.adopt")(function* (
    input: ProfileAdoptInput,
    discovered?: {
      readonly port?: number;
      readonly label?: string;
      readonly projects?: ReadonlyArray<ProfileProjectAssignment>;
      readonly instructions?: string;
    },
  ) {
    return yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const document = yield* readDocument();
        const resolvedBaseDir = path.resolve(expandHomePath(input.baseDir));
        if (resolvedBaseDir === resolvedHostBaseDir) {
          return yield* new ProfileStoreError({
            operation: "adopt",
            reason: "Cannot adopt the host server's own state directory as a child profile.",
          });
        }
        if (document.profiles.some((entry) => path.resolve(entry.baseDir) === resolvedBaseDir)) {
          return yield* new ProfileStoreError({
            operation: "adopt",
            reason: `Directory '${resolvedBaseDir}' is already managed as a profile.`,
          });
        }
        const stat = yield* fs.stat(resolvedBaseDir).pipe(
          Effect.mapError(
            (cause) =>
              new ProfileStoreError({
                operation: "adopt",
                reason: `Directory '${resolvedBaseDir}' does not exist or cannot be read.`,
                cause,
              }),
          ),
        );
        if (stat.type !== "Directory") {
          return yield* new ProfileStoreError({
            operation: "adopt",
            reason: `'${resolvedBaseDir}' is not a directory.`,
          });
        }
        const label =
          input.label ??
          discovered?.label ??
          path.basename(resolvedBaseDir).replace(/^\.t3-?/, "") ??
          "Profile";
        const slug = yield* ensureUniqueSlug(
          document.profiles,
          input.slug ?? slugifyProfileLabel(label),
          input.slug !== undefined,
        );
        const usedPorts = new Set(document.profiles.map((entry) => entry.port));
        const requestedPort =
          input.port ?? discovered?.port ?? allocateProfilePort(usedPorts, config.port);
        if (requestedPort === undefined) {
          return yield* new ProfileStoreError({
            operation: "adopt",
            reason: "No available port could be allocated for the adopted profile.",
          });
        }
        const port = yield* validatePort(document.profiles, requestedPort);
        const now = IsoDateTime.make(DateTime.formatIso(yield* DateTime.now));
        const adopted: ProfileConfig = {
          id: ProfileId.make(NodeCrypto.randomUUID()),
          slug,
          label,
          baseDir: resolvedBaseDir,
          adopted: true,
          port,
          autoStart: input.autoStart ?? true,
          networkMode: input.networkMode ?? "loopback",
          browserMode: input.browserMode ?? "desktop-isolated",
          projectsLocked: input.projectsLocked ?? true,
          projects: input.projects ?? discovered?.projects ?? [],
          allowedDrivers: input.allowedDrivers ?? [],
          defaultModelSelection: input.defaultModelSelection ?? null,
          maxRuntimeMode: input.maxRuntimeMode ?? null,
          defaultThreadEnvMode: input.defaultThreadEnvMode ?? "worktree",
          gitIdentity: input.gitIdentity ?? null,
          instructions: input.instructions ?? discovered?.instructions ?? "",
          createdAt: now,
          updatedAt: now,
        };
        yield* writeDocument({ version: 1, profiles: [...document.profiles, adopted] });
        return adopted;
      }),
    );
  });

  const update = Effect.fn("ProfileStore.update")(function* (
    id: ProfileId,
    patch: ProfileUpdatePatch,
  ) {
    return yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const document = yield* readDocument();
        const index = document.profiles.findIndex((entry) => entry.id === id);
        if (index === -1) {
          return yield* new ProfileNotFoundError({ id });
        }
        const current = document.profiles[index]!;
        const nextPort =
          patch.port === undefined
            ? current.port
            : yield* validatePort(document.profiles, patch.port, id);
        const updated: ProfileConfig = {
          ...current,
          ...(patch.label === undefined ? {} : { label: patch.label }),
          port: nextPort,
          ...(patch.autoStart === undefined ? {} : { autoStart: patch.autoStart }),
          ...(patch.networkMode === undefined ? {} : { networkMode: patch.networkMode }),
          ...(patch.browserMode === undefined ? {} : { browserMode: patch.browserMode }),
          ...(patch.projectsLocked === undefined ? {} : { projectsLocked: patch.projectsLocked }),
          ...(patch.projects === undefined ? {} : { projects: patch.projects }),
          ...(patch.allowedDrivers === undefined ? {} : { allowedDrivers: patch.allowedDrivers }),
          ...(patch.defaultModelSelection === undefined
            ? {}
            : { defaultModelSelection: patch.defaultModelSelection }),
          ...(patch.maxRuntimeMode === undefined ? {} : { maxRuntimeMode: patch.maxRuntimeMode }),
          ...(patch.defaultThreadEnvMode === undefined
            ? {}
            : { defaultThreadEnvMode: patch.defaultThreadEnvMode }),
          ...(patch.gitIdentity === undefined ? {} : { gitIdentity: patch.gitIdentity }),
          ...(patch.instructions === undefined ? {} : { instructions: patch.instructions }),
          updatedAt: IsoDateTime.make(DateTime.formatIso(yield* DateTime.now)),
        };
        const nextProfiles = [...document.profiles];
        nextProfiles[index] = updated;
        yield* writeDocument({ version: 1, profiles: nextProfiles });
        return updated;
      }),
    );
  });

  const remove = Effect.fn("ProfileStore.remove")(function* (
    id: ProfileId,
    options?: { readonly removeData?: boolean },
  ) {
    return yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const document = yield* readDocument();
        const target = document.profiles.find((entry) => entry.id === id);
        if (target === undefined) {
          return yield* new ProfileNotFoundError({ id });
        }
        const remaining = document.profiles.filter((entry) => entry.id !== id);
        yield* writeDocument({ version: 1, profiles: remaining });
        if (options?.removeData === true && !target.adopted) {
          yield* fs.remove(target.baseDir, { recursive: true, force: true }).pipe(
            Effect.catch((cause) =>
              Effect.logWarning("Failed to delete managed profile data directory.", {
                profileId: id,
                baseDir: target.baseDir,
                cause,
              }),
            ),
          );
        }
        return target;
      }),
    );
  });

  return ProfileStore.of({ list, get, create, adopt, update, remove });
});

export const layer = Layer.effect(ProfileStore, make);
