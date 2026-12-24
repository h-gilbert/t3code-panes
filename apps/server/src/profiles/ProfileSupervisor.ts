// oxlint-disable effecttsgo/node-builtin-import -- Supervises child t3 serve processes and reads local network interfaces.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { EnvironmentId, IsoDateTime } from "@t3tools/contracts/baseSchemas";
import type {
  ProfileAdoptInput,
  ProfileBrowserHostSessionResult,
  ProfileConfig,
  ProfileCreateInput,
  ProfileCreatePairingLinkResult,
  ProfileDeleteInput,
  ProfileId,
  ProfileProjectAssignment,
  ProfileRuntimeStatus,
  ProfileSetPasswordInput,
  ProfileSummary,
  ProfileUpdatePatch,
} from "@t3tools/contracts/profiles";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { buildTailscaleHttpsBaseUrl, readTailscaleStatus } from "@t3tools/tailscale";
import * as Context from "effect/Context";
import * as NodeTimers from "node:timers";
import * as Clock from "effect/Clock";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as PasswordAuthStore from "../auth/PasswordAuthStore.ts";
import {
  CLOUD_ENDPOINT_RUNTIME_CONFIG,
  CLOUD_LINK_REVOKED,
  CLOUD_LINKED_USER_ID,
} from "../cloud/config.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import { writeProfileManagedFiles } from "./ProfilePolicyWriter.ts";
import * as ProfileStore from "./ProfileStore.ts";

export class ProfileSupervisorError extends Schema.TaggedError<ProfileSupervisorError>()(
  "ProfileSupervisorError",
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

export type ProfileOperationError = ProfileSupervisorError | ProfileStore.ProfileStoreFailure;

interface ManagedChildProcess {
  readonly child: NodeChildProcess.ChildProcess;
  readonly pid: number;
  readonly startedAt: IsoDateTime;
  status: ProfileRuntimeStatus;
  lastError: string | null;
  stopping: boolean;
}

const decodeLegacyEndpoint = Schema.decodeOption(
  Schema.fromJsonString(Schema.Struct({ hostname: Schema.optional(Schema.String) })),
);

const CliPairingJson = Schema.Struct({
  credential: Schema.String,
  pairUrl: Schema.optional(Schema.String),
  expiresAt: Schema.String,
});
const decodeCliPairingJson = Schema.decodeUnknownOption(Schema.fromJsonString(CliPairingJson));

const CliSessionJson = Schema.Struct({
  token: Schema.String,
  expiresAt: Schema.String,
});
const decodeCliSessionJson = Schema.decodeUnknownOption(Schema.fromJsonString(CliSessionJson));

const ChildServerRuntimeFile = Schema.Struct({
  pid: Schema.optional(Schema.Number),
  port: Schema.optional(Schema.Number),
  startedAt: Schema.optional(Schema.String),
  serverVersion: Schema.optional(Schema.String),
});
const decodeChildServerRuntime = Schema.decodeUnknownOption(
  Schema.fromJsonString(ChildServerRuntimeFile),
);

function resolveSelfCliCommand(): {
  readonly executable: string;
  readonly baseArgs: ReadonlyArray<string>;
  readonly isElectron: boolean;
} {
  const isElectron = typeof process.versions.electron === "string";
  const entrypoint = process.argv[1];
  // Packaged single-executable binaries have no separate script path as argv[1].
  const looksLikeScript =
    typeof entrypoint === "string" &&
    entrypoint.length > 0 &&
    !entrypoint.startsWith("-") &&
    (entrypoint.endsWith(".mjs") ||
      entrypoint.endsWith(".js") ||
      entrypoint.endsWith(".cjs") ||
      entrypoint.endsWith(".ts") ||
      entrypoint.includes("app.asar"));
  return {
    executable: process.execPath,
    baseArgs: looksLikeScript ? [...process.execArgv, entrypoint] : [],
    isElectron,
  };
}

function buildChildEnv(
  profile: ProfileConfig,
  isElectron: boolean,
): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env };
  delete env.T3CODE_PORT;
  delete env.T3CODE_HOST;
  delete env.T3CODE_MODE;
  delete env.T3CODE_TRACE_FILE;
  delete env.T3CODE_BOOTSTRAP_FD;
  delete env.T3CODE_TAILSCALE_SERVE;
  delete env.T3CODE_TAILSCALE_SERVE_PORT;
  delete env.T3CODE_DEV_AUTH_TOKEN;
  delete env.T3CODE_DESKTOP_BOOTSTRAP_TOKEN;
  delete env.T3CODE_DESKTOP_BOOTSTRAP_SECRET;
  delete env.T3CODE_DESKTOP_READINESS_SECRET;
  delete env.T3CODE_DESKTOP_BROWSER_FD;
  delete env.T3CODE_DESKTOP_BROWSER_CONTROL_FD;
  delete env.T3CODE_DESKTOP_TELEMETRY_FD;
  delete env.T3CODE_DESKTOP_TELEMETRY_CONTROL_FD;
  if (isElectron) {
    env.ELECTRON_RUN_AS_NODE = "1";
  }
  env.T3CODE_HOME = profile.baseDir;
  env.T3CODE_ENVIRONMENT_LABEL = profile.label;
  env.GH_CONFIG_DIR = profile.gitIdentity?.ghConfigDir ?? NodePath.join(profile.baseDir, "gh");
  if (profile.gitIdentity !== null) {
    env.GIT_AUTHOR_NAME = profile.gitIdentity.authorName;
    env.GIT_AUTHOR_EMAIL = profile.gitIdentity.authorEmail;
    env.GIT_COMMITTER_NAME = profile.gitIdentity.authorName;
    env.GIT_COMMITTER_EMAIL = profile.gitIdentity.authorEmail;
  }
  return env;
}

function collectNetworkUrls(port: number): ReadonlyArray<string> {
  const interfaces = NodeOS.networkInterfaces();
  const urls: Array<string> = [];
  const seen = new Set<string>();
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      if (entry.family !== "IPv4" || entry.internal) continue;
      if (seen.has(entry.address)) continue;
      seen.add(entry.address);
      urls.push(`http://${entry.address}:${port}`);
    }
  }
  // Prefer Tailscale CGNAT (100.64.0.0/10) first for convenience.
  return urls.toSorted((left, right) => {
    const leftTs = left.startsWith("http://100.") ? 0 : 1;
    const rightTs = right.startsWith("http://100.") ? 0 : 1;
    return leftTs - rightTs || left.localeCompare(right);
  });
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function readTextIfPresent(filePath: string): Promise<string | undefined> {
  try {
    return await NodeFSP.readFile(filePath, "utf8");
  } catch {
    return undefined;
  }
}

function parseGithubUserFromHostsYaml(raw: string | undefined): string | null {
  if (!raw) return null;
  const match = raw.match(/^\s+user:\s*([^\s#]+)/m);
  return match?.[1]?.trim() || null;
}

async function inspectAdoptedDirectory(baseDir: string): Promise<{
  readonly port?: number;
  readonly label?: string;
  readonly projects?: ReadonlyArray<ProfileProjectAssignment>;
  readonly instructions?: string;
}> {
  const stateDir = NodePath.join(baseDir, "userdata");
  const runtimeRaw = await readTextIfPresent(NodePath.join(stateDir, "server-runtime.json"));
  const runtime = runtimeRaw ? decodeChildServerRuntime(runtimeRaw) : undefined;
  const port =
    runtime?._tag === "Some" &&
    typeof runtime.value.port === "number" &&
    Number.isInteger(runtime.value.port)
      ? runtime.value.port
      : undefined;

  const instructionsCandidates = [
    NodePath.join(baseDir, "profile-instructions.md"),
    NodePath.join(baseDir, "emile-instructions.md"),
  ];
  let instructions: string | undefined;
  for (const candidate of instructionsCandidates) {
    const text = await readTextIfPresent(candidate);
    if (text && text.trim().length > 0) {
      instructions = text.trim();
      break;
    }
  }

  let projects: Array<ProfileProjectAssignment> | undefined;
  const dbPath = NodePath.join(stateDir, "statev2.sqlite");
  try {
    await NodeFSP.access(dbPath);
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const rows = db
        .prepare(
          "SELECT title, workspace_root, tracked_folders_json FROM projection_projects WHERE deleted_at IS NULL",
        )
        .all() as ReadonlyArray<{
        readonly title?: unknown;
        readonly workspace_root?: unknown;
        readonly tracked_folders_json?: unknown;
      }>;
      const parsed: Array<ProfileProjectAssignment> = [];
      for (const row of rows) {
        if (typeof row.title !== "string" || typeof row.workspace_root !== "string") continue;
        let trackedFolderPaths: Array<string> | undefined;
        if (typeof row.tracked_folders_json === "string") {
          try {
            const folders = JSON.parse(row.tracked_folders_json) as ReadonlyArray<{
              readonly path?: unknown;
            }>;
            const paths = folders
              .map((entry) => (typeof entry.path === "string" ? entry.path.trim() : ""))
              .filter((value) => value.length > 0);
            if (paths.length > 0) trackedFolderPaths = paths;
          } catch {
            // Ignore malformed tracked_folders_json on adopt discovery.
          }
        }
        parsed.push({
          title: row.title,
          workspaceRoot: row.workspace_root,
          ...(trackedFolderPaths ? { trackedFolderPaths } : {}),
        });
      }
      if (parsed.length > 0) projects = parsed;
    } finally {
      db.close();
    }
  } catch {
    // Directory may not have a SQLite database yet; adopt still succeeds cleanly.
  }

  return {
    ...(port === undefined ? {} : { port }),
    ...(projects === undefined ? {} : { projects }),
    ...(instructions === undefined ? {} : { instructions }),
  };
}

function probeLoopbackHealth(port: number) {
  return HttpClient.get(`http://127.0.0.1:${port}/api/auth/session`).pipe(
    Effect.map((response) => response.status >= 200 && response.status < 300),
    Effect.timeout("1 second"),
    Effect.orElseSucceed(() => false),
    Effect.provide(FetchHttpClient.layer),
  );
}

async function stopChildGracefully(managed: ManagedChildProcess): Promise<void> {
  managed.stopping = true;
  if (managed.child.exitCode !== null || managed.child.killed) {
    return;
  }
  await new Promise<void>((resolve) => {
    // oxlint-disable-next-line effecttsgo/global-timers -- The child exit handler cancels this real process deadline.
    const forceTimer = NodeTimers.setTimeout(() => {
      try {
        managed.child.kill("SIGKILL");
      } catch {
        // Already exited.
      }
      resolve();
    }, 5_000);
    managed.child.once("exit", () => {
      clearTimeout(forceTimer);
      resolve();
    });
    try {
      managed.child.kill("SIGTERM");
    } catch {
      clearTimeout(forceTimer);
      resolve();
    }
  });
}

function runCliJson(input: {
  readonly executable: string;
  readonly baseArgs: ReadonlyArray<string>;
  readonly cliArgs: ReadonlyArray<string>;
  readonly env: Record<string, string | undefined>;
}): Effect.Effect<string, ProfileSupervisorError> {
  return Effect.tryPromise({
    try: () =>
      new Promise<string>((resolve, reject) => {
        const child = NodeChildProcess.spawn(
          input.executable,
          [...input.baseArgs, ...input.cliArgs],
          {
            env: input.env,
            stdio: ["ignore", "pipe", "pipe"],
          },
        );
        let stdout = "";
        let stderr = "";
        // oxlint-disable-next-line effecttsgo/global-timers -- The child exit handler cancels this real process deadline.
        const timeout = NodeTimers.setTimeout(() => {
          child.kill("SIGKILL");
          reject(new Error("Timed out running profile auth helper."));
        }, 15_000);
        child.stdout.on("data", (chunk: Buffer) => {
          stdout += chunk.toString("utf8");
        });
        child.stderr.on("data", (chunk: Buffer) => {
          stderr += chunk.toString("utf8");
        });
        child.once("error", (error) => {
          clearTimeout(timeout);
          reject(error);
        });
        child.once("exit", (code) => {
          clearTimeout(timeout);
          if (code === 0) {
            resolve(stdout.trim());
          } else {
            reject(
              new Error(
                stderr.trim() || stdout.trim() || `Profile auth command exited with code ${code}.`,
              ),
            );
          }
        });
      }),
    catch: (cause) =>
      new ProfileSupervisorError({
        operation: "cli",
        reason: cause instanceof Error ? cause.message : "Failed to run profile auth command.",
        cause,
      }),
  });
}

export class ProfileSupervisor extends Context.Service<
  ProfileSupervisor,
  {
    readonly list: Effect.Effect<ReadonlyArray<ProfileSummary>, ProfileOperationError>;
    readonly create: (
      input: ProfileCreateInput,
    ) => Effect.Effect<ProfileSummary, ProfileOperationError>;
    readonly adopt: (
      input: ProfileAdoptInput,
    ) => Effect.Effect<ProfileSummary, ProfileOperationError>;
    readonly update: (
      id: ProfileId,
      patch: ProfileUpdatePatch,
    ) => Effect.Effect<ProfileSummary, ProfileOperationError>;
    readonly remove: (input: ProfileDeleteInput) => Effect.Effect<void, ProfileOperationError>;
    readonly start: (id: ProfileId) => Effect.Effect<ProfileSummary, ProfileOperationError>;
    readonly stop: (id: ProfileId) => Effect.Effect<ProfileSummary, ProfileOperationError>;
    readonly restart: (id: ProfileId) => Effect.Effect<ProfileSummary, ProfileOperationError>;
    readonly setPassword: (
      input: ProfileSetPasswordInput,
    ) => Effect.Effect<ProfileSummary, ProfileOperationError>;
    readonly createPairingLink: (
      id: ProfileId,
    ) => Effect.Effect<ProfileCreatePairingLinkResult, ProfileOperationError>;
    readonly getBrowserHostSession: (
      id: ProfileId,
    ) => Effect.Effect<ProfileBrowserHostSessionResult, ProfileOperationError>;
  }
>()("t3/profiles/ProfileSupervisor") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const environment = yield* ServerEnvironment.ServerEnvironment;
  const managedPolicy = yield* ManagedPolicy.ManagedPolicy;
  const store = yield* ProfileStore.ProfileStore;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const spawnerOption = yield* Effect.serviceOption(ChildProcessSpawner.ChildProcessSpawner);
  const lifecycleLock = yield* Semaphore.make(1);
  const children = new Map<ProfileId, ManagedChildProcess>();
  const selfCli = resolveSelfCliCommand();

  const resolveTailscaleHttpsUrl = (port: number): Effect.Effect<string | null> => {
    if (Option.isNone(spawnerOption)) return Effect.succeed(null);
    return readTailscaleStatus.pipe(
      Effect.map((status) =>
        status.magicDnsName !== null
          ? buildTailscaleHttpsBaseUrl({ magicDnsName: status.magicDnsName, servePort: port })
          : null,
      ),
      Effect.timeoutOption(Duration.seconds(2)),
      Effect.map((value) => (Option.isSome(value) ? value.value : null)),
      Effect.orElseSucceed(() => null),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawnerOption.value),
    );
  };

  const ensureAllowed = (operation: string): Effect.Effect<void, ProfileSupervisorError> => {
    const deniedOrg = ManagedPolicy.deniedBy(managedPolicy, "profiles");
    if (deniedOrg !== undefined) {
      return Effect.fail(
        new ProfileSupervisorError({
          operation,
          reason: `${deniedOrg}'s policy does not allow managing profiles inside this environment.`,
        }),
      );
    }
    return Effect.void;
  };

  const writeManagedFiles = Effect.fn("ProfileSupervisor.writeManagedFiles")(function* (
    profile: ProfileConfig,
  ) {
    const hostEnvironmentId = yield* environment.getEnvironmentId;
    const descriptor = yield* environment.getDescriptor;
    yield* writeProfileManagedFiles({
      profile,
      hostEnvironmentId,
      hostOrganizationLabel: descriptor.label || "Host Profile",
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.provideService(HostProcess.Platform, platform),
      Effect.mapError(
        (cause) =>
          new ProfileSupervisorError({
            operation: "policy",
            reason: cause.message,
            cause,
          }),
      ),
    );
  });

  const summarize = Effect.fn("ProfileSupervisor.summarize")(function* (
    profile: ProfileConfig,
  ): Effect.fn.Return<ProfileSummary> {
    const stateDir = path.join(profile.baseDir, "userdata");
    const secretsDir = path.join(stateDir, "secrets");
    const ghConfigDir = profile.gitIdentity?.ghConfigDir ?? path.join(profile.baseDir, "gh");

    const managed = children.get(profile.id);
    const [
      rawEnvId,
      runtimeRaw,
      passwordRecord,
      ghHostsRaw,
      linkedUserIdRaw,
      revokedRaw,
      endpointConfigRaw,
    ] = yield* Effect.all([
      Effect.promise(() => readTextIfPresent(path.join(stateDir, "environment-id"))),
      Effect.promise(() => readTextIfPresent(path.join(stateDir, "server-runtime.json"))),
      PasswordAuthStore.readPasswordAuthRecord(secretsDir),
      Effect.promise(() => readTextIfPresent(path.join(ghConfigDir, "hosts.yml"))),
      Effect.promise(() => readTextIfPresent(path.join(secretsDir, `${CLOUD_LINKED_USER_ID}.bin`))),
      Effect.promise(() => readTextIfPresent(path.join(secretsDir, `${CLOUD_LINK_REVOKED}.bin`))),
      Effect.promise(() =>
        readTextIfPresent(path.join(secretsDir, `${CLOUD_ENDPOINT_RUNTIME_CONFIG}.bin`)),
      ),
    ]);

    const runtimeDecoded = runtimeRaw ? decodeChildServerRuntime(runtimeRaw) : undefined;
    const runtimeInfo = runtimeDecoded?._tag === "Some" ? runtimeDecoded.value : undefined;
    const runtimePid =
      typeof runtimeInfo?.pid === "number" && Number.isInteger(runtimeInfo.pid)
        ? runtimeInfo.pid
        : null;
    const externalAlive = managed === undefined && runtimePid !== null && isPidAlive(runtimePid);

    let status: ProfileRuntimeStatus = "stopped";
    let pid: number | null = null;
    let lastError: string | null = null;
    let startedAt: IsoDateTime | null = null;

    if (managed !== undefined) {
      status = managed.status;
      pid = managed.status === "running" || managed.status === "starting" ? managed.pid : null;
      lastError = managed.lastError;
      startedAt = managed.startedAt;
    } else if (externalAlive) {
      status = "running";
      pid = runtimePid;
      startedAt = runtimeInfo?.startedAt ? IsoDateTime.make(runtimeInfo.startedAt) : null;
    }

    const trimmedEnvId = rawEnvId?.trim();
    const environmentId = trimmedEnvId ? EnvironmentId.make(trimmedEnvId) : null;

    const connectLinked = Boolean(linkedUserIdRaw?.trim()) && !revokedRaw?.trim();
    let connectHostname: string | null = null;
    if (connectLinked && endpointConfigRaw) {
      const parsed = decodeLegacyEndpoint(endpointConfigRaw);
      if (parsed._tag === "Some" && parsed.value.hostname) {
        connectHostname = parsed.value.hostname;
      }
    }

    const tailscaleHttpsUrl =
      profile.networkMode === "tailscale-lan"
        ? yield* resolveTailscaleHttpsUrl(profile.port)
        : null;
    const rawNetworkUrls =
      profile.networkMode === "tailscale-lan" ? collectNetworkUrls(profile.port) : [];
    const networkUrls =
      tailscaleHttpsUrl !== null ? [tailscaleHttpsUrl, ...rawNetworkUrls] : rawNetworkUrls;

    return {
      config: profile,
      status,
      environmentId,
      pid,
      serverVersion: runtimeInfo?.serverVersion ?? null,
      loopbackUrl: `http://127.0.0.1:${profile.port}`,
      networkUrls,
      passwordUsername: passwordRecord?.username ?? null,
      githubAccount: parseGithubUserFromHostsYaml(ghHostsRaw),
      connectLinked,
      connectHostname,
      lastError,
      startedAt,
    };
  });

  const startUnlocked = Effect.fn("ProfileSupervisor.startUnlocked")(function* (
    profile: ProfileConfig,
  ) {
    const existing = children.get(profile.id);
    if (
      existing !== undefined &&
      (existing.status === "running" || existing.status === "starting")
    ) {
      return yield* summarize(profile);
    }

    yield* writeManagedFiles(profile);

    // Avoid colliding with an already-running external process on an adopted directory.
    const alreadyListening = yield* probeLoopbackHealth(profile.port);
    if (alreadyListening) {
      return yield* summarize(profile);
    }

    const hostBind = profile.networkMode === "tailscale-lan" ? "0.0.0.0" : "127.0.0.1";
    const serveArgs = [
      ...selfCli.baseArgs,
      "serve",
      "--base-dir",
      profile.baseDir,
      "--port",
      String(profile.port),
      "--host",
      hostBind,
      "--no-browser",
      ...(profile.networkMode === "tailscale-lan"
        ? ["--tailscale-serve", "--tailscale-serve-port", String(profile.port)]
        : []),
      ...(config.devUrl ? ["--dev-url", config.devUrl.href] : []),
    ];

    const child = NodeChildProcess.spawn(selfCli.executable, serveArgs, {
      env: buildChildEnv(profile, selfCli.isElectron),
      stdio: ["ignore", "pipe", "pipe"],
    });

    if (typeof child.pid !== "number") {
      return yield* new ProfileSupervisorError({
        operation: "start",
        reason: `Failed to spawn child server for profile '${profile.label}'.`,
      });
    }

    const managed: ManagedChildProcess = {
      child,
      pid: child.pid,
      startedAt: IsoDateTime.make(DateTime.formatIso(yield* DateTime.now)),
      status: "starting",
      lastError: null,
      stopping: false,
    };
    children.set(profile.id, managed);

    let stderrTail = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      stderrTail = `${stderrTail}${chunk.toString("utf8")}`.slice(-2000);
    });
    child.stdout?.resume();

    child.once("error", (error) => {
      managed.status = "error";
      managed.lastError = error.message;
    });
    child.once("exit", (code, signal) => {
      if (children.get(profile.id) !== managed) return;
      if (managed.stopping) {
        children.delete(profile.id);
        return;
      }
      managed.status = "error";
      managed.lastError =
        stderrTail.trim() ||
        `Profile server exited unexpectedly (code=${code ?? "null"}, signal=${signal ?? "none"}).`;
    });

    // Wait up to 12s for the child HTTP endpoint to start answering.
    let ready = false;
    const deadline = (yield* Clock.currentTimeMillis) + 12_000;
    while ((yield* Clock.currentTimeMillis) < deadline) {
      if (managed.status === "error" || managed.stopping) break;
      if (yield* probeLoopbackHealth(profile.port)) {
        ready = true;
        break;
      }
      yield* Effect.sleep("250 millis");
    }

    if (ready && !managed.stopping) {
      managed.status = "running";
      managed.lastError = null;
    } else if (!managed.stopping && managed.status === "starting") {
      managed.status = "error";
      managed.lastError =
        stderrTail.trim() ||
        `Timed out waiting for profile '${profile.label}' to listen on port ${profile.port}.`;
    }

    return yield* summarize(profile);
  });

  const stopUnlocked = Effect.fn("ProfileSupervisor.stopUnlocked")(function* (
    profile: ProfileConfig,
  ) {
    const managed = children.get(profile.id);
    if (managed !== undefined) {
      yield* Effect.promise(() => stopChildGracefully(managed));
      children.delete(profile.id);
    }
    return yield* summarize(profile);
  });

  // Cleanly stop all supervised child servers when the host server shuts down or updates.
  yield* Effect.addFinalizer(() =>
    Effect.suspend(() => {
      const active = [...children.values()];
      children.clear();
      return Effect.forEach(
        active,
        (managed) => Effect.promise(() => stopChildGracefully(managed)),
        {
          concurrency: "unbounded",
          discard: true,
        },
      );
    }),
  );

  if (ManagedPolicy.deniedBy(managedPolicy, "profiles") === undefined) {
    yield* Effect.forkScoped(
      Effect.gen(function* () {
        const profiles = yield* store.list.pipe(Effect.orElseSucceed(() => []));
        for (const profile of profiles) {
          if (!profile.autoStart) continue;
          yield* lifecycleLock
            .withPermits(1)(startUnlocked(profile))
            .pipe(
              Effect.catch((cause) =>
                Effect.logWarning("Failed to auto-start managed profile.", {
                  profileId: profile.id,
                  label: profile.label,
                  cause,
                }),
              ),
            );
        }
      }),
    );
  }

  const list = Effect.gen(function* () {
    const deniedOrg = ManagedPolicy.deniedBy(managedPolicy, "profiles");
    if (deniedOrg !== undefined) {
      return [] as ReadonlyArray<ProfileSummary>;
    }
    const profiles = yield* store.list;
    return yield* Effect.forEach(profiles, summarize);
  }).pipe(Effect.withSpan("ProfileSupervisor.list"));

  const create = Effect.fn("ProfileSupervisor.create")(function* (input: ProfileCreateInput) {
    yield* ensureAllowed("create");
    const created = yield* store.create(input);
    if (input.passwordLogin !== undefined) {
      const secretsDir = path.join(created.baseDir, "userdata", "secrets");
      yield* PasswordAuthStore.writePasswordAuthRecord(secretsDir, input.passwordLogin).pipe(
        Effect.mapError(
          (cause) =>
            new ProfileSupervisorError({
              operation: "setPassword",
              reason: "Failed to save password credentials for the new profile.",
              cause,
            }),
        ),
      );
    }
    yield* writeManagedFiles(created);
    if (created.autoStart) {
      return yield* lifecycleLock.withPermits(1)(startUnlocked(created));
    }
    return yield* summarize(created);
  });

  const adopt = Effect.fn("ProfileSupervisor.adopt")(function* (input: ProfileAdoptInput) {
    yield* ensureAllowed("adopt");
    const expandedDir = input.baseDir.startsWith("~/")
      ? `${NodeOS.homedir()}${input.baseDir.slice(1)}`
      : input.baseDir;
    const discovered = yield* Effect.promise(() =>
      inspectAdoptedDirectory(path.resolve(expandedDir)),
    );
    const adopted = yield* store.adopt(input, discovered);
    yield* writeManagedFiles(adopted);
    if (adopted.autoStart) {
      return yield* lifecycleLock.withPermits(1)(startUnlocked(adopted));
    }
    return yield* summarize(adopted);
  });

  const update = Effect.fn("ProfileSupervisor.update")(function* (
    id: ProfileId,
    patch: ProfileUpdatePatch,
  ) {
    yield* ensureAllowed("update");
    const updated = yield* store.update(id, patch);
    yield* writeManagedFiles(updated);
    const wasManaged = children.has(id);
    if (wasManaged) {
      return yield* lifecycleLock.withPermits(1)(
        stopUnlocked(updated).pipe(Effect.andThen(startUnlocked(updated))),
      );
    }
    return yield* summarize(updated);
  });

  const remove = Effect.fn("ProfileSupervisor.remove")(function* (input: ProfileDeleteInput) {
    yield* ensureAllowed("delete");
    const existing = yield* store.get(input.id);
    yield* lifecycleLock.withPermits(1)(stopUnlocked(existing));
    yield* store.remove(
      input.id,
      input.removeData === undefined ? undefined : { removeData: input.removeData },
    );
  });

  const start = Effect.fn("ProfileSupervisor.start")(function* (id: ProfileId) {
    yield* ensureAllowed("start");
    const profile = yield* store.get(id);
    return yield* lifecycleLock.withPermits(1)(startUnlocked(profile));
  });

  const stop = Effect.fn("ProfileSupervisor.stop")(function* (id: ProfileId) {
    yield* ensureAllowed("stop");
    const profile = yield* store.get(id);
    return yield* lifecycleLock.withPermits(1)(stopUnlocked(profile));
  });

  const restart = Effect.fn("ProfileSupervisor.restart")(function* (id: ProfileId) {
    yield* ensureAllowed("restart");
    const profile = yield* store.get(id);
    return yield* lifecycleLock.withPermits(1)(
      stopUnlocked(profile).pipe(Effect.andThen(startUnlocked(profile))),
    );
  });

  const setPassword = Effect.fn("ProfileSupervisor.setPassword")(function* (
    input: ProfileSetPasswordInput,
  ) {
    yield* ensureAllowed("setPassword");
    const profile = yield* store.get(input.id);
    const secretsDir = path.join(profile.baseDir, "userdata", "secrets");
    if ("clear" in input && input.clear) {
      yield* PasswordAuthStore.clearPasswordAuthRecord(secretsDir).pipe(
        Effect.mapError(
          (cause) =>
            new ProfileSupervisorError({
              operation: "setPassword",
              reason: "Failed to clear password credentials.",
              cause,
            }),
        ),
      );
    } else if ("username" in input) {
      yield* PasswordAuthStore.writePasswordAuthRecord(secretsDir, {
        username: input.username,
        password: input.password,
      }).pipe(
        Effect.mapError(
          (cause) =>
            new ProfileSupervisorError({
              operation: "setPassword",
              reason: "Failed to save password credentials.",
              cause,
            }),
        ),
      );
    }
    return yield* summarize(profile);
  });

  const createPairingLink = Effect.fn("ProfileSupervisor.createPairingLink")(function* (
    id: ProfileId,
  ) {
    yield* ensureAllowed("createPairingLink");
    const profile = yield* store.get(id);
    const summary = yield* summarize(profile);
    const baseUrl =
      summary.connectHostname !== null
        ? `https://${summary.connectHostname}`
        : (summary.networkUrls[0] ?? summary.loopbackUrl);
    const raw = yield* runCliJson({
      executable: selfCli.executable,
      baseArgs: selfCli.baseArgs,
      cliArgs: [
        "auth",
        "pairing",
        "create",
        "--base-dir",
        profile.baseDir,
        "--base-url",
        baseUrl,
        "--label",
        `${profile.label} pairing link`,
        "--json",
      ],
      env: buildChildEnv(profile, selfCli.isElectron),
    });
    const decoded = decodeCliPairingJson(raw);
    if (decoded._tag === "None") {
      return yield* new ProfileSupervisorError({
        operation: "createPairingLink",
        reason: "Profile pairing command returned an unexpected payload.",
      });
    }
    const expiresAt = DateTime.makeUnsafe(decoded.value.expiresAt);
    const pairingUrl =
      decoded.value.pairUrl ??
      `${baseUrl}/pair#token=${encodeURIComponent(decoded.value.credential)}`;
    return {
      pairingUrl,
      token: decoded.value.credential,
      expiresAt,
    } satisfies ProfileCreatePairingLinkResult;
  });

  const getBrowserHostSession = Effect.fn("ProfileSupervisor.getBrowserHostSession")(function* (
    id: ProfileId,
  ) {
    yield* ensureAllowed("getBrowserHostSession");
    const profile = yield* store.get(id);
    const summary = yield* summarize(profile);
    if (summary.status !== "running" || summary.environmentId === null) {
      return yield* new ProfileSupervisorError({
        operation: "getBrowserHostSession",
        reason: `Profile '${profile.label}' must be running before connecting its browser host.`,
      });
    }
    const raw = yield* runCliJson({
      executable: selfCli.executable,
      baseArgs: selfCli.baseArgs,
      cliArgs: [
        "auth",
        "session",
        "issue",
        "--base-dir",
        profile.baseDir,
        "--scope",
        "preview:operate",
        "--scope",
        "orchestration:read",
        "--ttl",
        "7d",
        "--label",
        "Host Desktop Browser",
        "--subject",
        "host-desktop-browser",
        "--json",
      ],
      env: buildChildEnv(profile, selfCli.isElectron),
    });
    const decoded = decodeCliSessionJson(raw);
    if (decoded._tag === "None") {
      return yield* new ProfileSupervisorError({
        operation: "getBrowserHostSession",
        reason: "Profile session command returned an unexpected payload.",
      });
    }
    return {
      profileId: profile.id,
      environmentId: summary.environmentId,
      httpBaseUrl: summary.loopbackUrl,
      accessToken: decoded.value.token,
      expiresAt: DateTime.makeUnsafe(decoded.value.expiresAt),
    } satisfies ProfileBrowserHostSessionResult;
  });

  return ProfileSupervisor.of({
    list,
    create,
    adopt,
    update,
    remove,
    start,
    stop,
    restart,
    setPassword,
    createPairingLink,
    getBrowserHostSession,
  });
});

export const layer = Layer.effect(ProfileSupervisor, make);
