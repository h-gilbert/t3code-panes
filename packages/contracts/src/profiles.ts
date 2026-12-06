import * as Schema from "effect/Schema";

import { EnvironmentId, IsoDateTime, TrimmedNonEmptyString, TrimmedString } from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { ThreadEnvMode } from "./environment.ts";
import { ProviderDriverKind } from "./providerInstance.ts";
import { RuntimeMode } from "./providerPolicy.ts";

export const ProfileId = TrimmedNonEmptyString.pipe(Schema.brand("ProfileId"));
export type ProfileId = typeof ProfileId.Type;

export const ProfileSlug = TrimmedNonEmptyString.check(
  Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,31}$/),
);
export type ProfileSlug = typeof ProfileSlug.Type;

export const ProfileNetworkMode = Schema.Literals(["loopback", "tailscale-lan"]);
export type ProfileNetworkMode = typeof ProfileNetworkMode.Type;

export const ProfileBrowserMode = Schema.Literals(["desktop-isolated", "headless"]);
export type ProfileBrowserMode = typeof ProfileBrowserMode.Type;

export const ProfileRuntimeStatus = Schema.Literals(["stopped", "starting", "running", "error"]);
export type ProfileRuntimeStatus = typeof ProfileRuntimeStatus.Type;

export const BrowserHostPartitionIsolation = Schema.Literals(["host", "environment"]);
export type BrowserHostPartitionIsolation = typeof BrowserHostPartitionIsolation.Type;

export const ProfileProjectAssignment = Schema.Struct({
  title: TrimmedNonEmptyString,
  workspaceRoot: TrimmedNonEmptyString,
  /** When set, only these sub-repository paths inside `workspaceRoot` are tracked. */
  trackedFolderPaths: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
});
export type ProfileProjectAssignment = typeof ProfileProjectAssignment.Type;

export const ProfileGitIdentity = Schema.Struct({
  authorName: TrimmedNonEmptyString,
  authorEmail: TrimmedNonEmptyString,
  /** Optional custom `GH_CONFIG_DIR`; defaults to `<baseDir>/gh`. */
  ghConfigDir: Schema.optionalKey(TrimmedNonEmptyString),
});
export type ProfileGitIdentity = typeof ProfileGitIdentity.Type;

export const ProfileConfig = Schema.Struct({
  id: ProfileId,
  slug: ProfileSlug,
  label: TrimmedNonEmptyString,
  baseDir: TrimmedNonEmptyString,
  adopted: Schema.Boolean,
  port: Schema.Int.check(Schema.isBetween({ minimum: 1024, maximum: 65535 })),
  autoStart: Schema.Boolean,
  networkMode: ProfileNetworkMode,
  browserMode: ProfileBrowserMode,
  projectsLocked: Schema.Boolean,
  projects: Schema.Array(ProfileProjectAssignment),
  /** Empty means all host providers are allowed. */
  allowedDrivers: Schema.Array(ProviderDriverKind),
  defaultModelSelection: Schema.NullOr(ModelSelection),
  maxRuntimeMode: Schema.NullOr(RuntimeMode),
  defaultThreadEnvMode: ThreadEnvMode,
  gitIdentity: Schema.NullOr(ProfileGitIdentity),
  instructions: TrimmedString.check(Schema.isMaxLength(16_000)),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type ProfileConfig = typeof ProfileConfig.Type;

export const ProfileSummary = Schema.Struct({
  config: ProfileConfig,
  status: ProfileRuntimeStatus,
  environmentId: Schema.NullOr(EnvironmentId),
  pid: Schema.NullOr(Schema.Int),
  serverVersion: Schema.NullOr(TrimmedNonEmptyString),
  loopbackUrl: TrimmedNonEmptyString,
  networkUrls: Schema.Array(TrimmedNonEmptyString),
  passwordUsername: Schema.NullOr(TrimmedNonEmptyString),
  githubAccount: Schema.NullOr(TrimmedNonEmptyString),
  connectLinked: Schema.Boolean,
  connectHostname: Schema.NullOr(TrimmedNonEmptyString),
  lastError: Schema.NullOr(Schema.String),
  startedAt: Schema.NullOr(IsoDateTime),
});
export type ProfileSummary = typeof ProfileSummary.Type;

export const ProfilesListResult = Schema.Struct({
  profiles: Schema.Array(ProfileSummary),
});
export type ProfilesListResult = typeof ProfilesListResult.Type;

export const ProfilePasswordCredentialsInput = Schema.Struct({
  username: TrimmedNonEmptyString.check(Schema.isMaxLength(64)),
  password: TrimmedNonEmptyString.check(Schema.isMinLength(4), Schema.isMaxLength(256)),
});
export type ProfilePasswordCredentialsInput = typeof ProfilePasswordCredentialsInput.Type;

export const ProfileCreateInput = Schema.Struct({
  label: TrimmedNonEmptyString,
  slug: Schema.optionalKey(ProfileSlug),
  port: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1024, maximum: 65535 }))),
  autoStart: Schema.optionalKey(Schema.Boolean),
  networkMode: Schema.optionalKey(ProfileNetworkMode),
  browserMode: Schema.optionalKey(ProfileBrowserMode),
  projectsLocked: Schema.optionalKey(Schema.Boolean),
  projects: Schema.optionalKey(Schema.Array(ProfileProjectAssignment)),
  allowedDrivers: Schema.optionalKey(Schema.Array(ProviderDriverKind)),
  defaultModelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  maxRuntimeMode: Schema.optionalKey(Schema.NullOr(RuntimeMode)),
  defaultThreadEnvMode: Schema.optionalKey(ThreadEnvMode),
  gitIdentity: Schema.optionalKey(Schema.NullOr(ProfileGitIdentity)),
  instructions: Schema.optionalKey(TrimmedString.check(Schema.isMaxLength(16_000))),
  passwordLogin: Schema.optionalKey(ProfilePasswordCredentialsInput),
});
export type ProfileCreateInput = typeof ProfileCreateInput.Type;

export const ProfileAdoptInput = Schema.Struct({
  baseDir: TrimmedNonEmptyString,
  label: Schema.optionalKey(TrimmedNonEmptyString),
  slug: Schema.optionalKey(ProfileSlug),
  port: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1024, maximum: 65535 }))),
  autoStart: Schema.optionalKey(Schema.Boolean),
  networkMode: Schema.optionalKey(ProfileNetworkMode),
  browserMode: Schema.optionalKey(ProfileBrowserMode),
  projectsLocked: Schema.optionalKey(Schema.Boolean),
  projects: Schema.optionalKey(Schema.Array(ProfileProjectAssignment)),
  allowedDrivers: Schema.optionalKey(Schema.Array(ProviderDriverKind)),
  defaultModelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  maxRuntimeMode: Schema.optionalKey(Schema.NullOr(RuntimeMode)),
  defaultThreadEnvMode: Schema.optionalKey(ThreadEnvMode),
  gitIdentity: Schema.optionalKey(Schema.NullOr(ProfileGitIdentity)),
  instructions: Schema.optionalKey(TrimmedString.check(Schema.isMaxLength(16_000))),
});
export type ProfileAdoptInput = typeof ProfileAdoptInput.Type;

export const ProfileUpdatePatch = Schema.Struct({
  label: Schema.optionalKey(TrimmedNonEmptyString),
  port: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1024, maximum: 65535 }))),
  autoStart: Schema.optionalKey(Schema.Boolean),
  networkMode: Schema.optionalKey(ProfileNetworkMode),
  browserMode: Schema.optionalKey(ProfileBrowserMode),
  projectsLocked: Schema.optionalKey(Schema.Boolean),
  projects: Schema.optionalKey(Schema.Array(ProfileProjectAssignment)),
  allowedDrivers: Schema.optionalKey(Schema.Array(ProviderDriverKind)),
  defaultModelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  maxRuntimeMode: Schema.optionalKey(Schema.NullOr(RuntimeMode)),
  defaultThreadEnvMode: Schema.optionalKey(ThreadEnvMode),
  gitIdentity: Schema.optionalKey(Schema.NullOr(ProfileGitIdentity)),
  instructions: Schema.optionalKey(TrimmedString.check(Schema.isMaxLength(16_000))),
});
export type ProfileUpdatePatch = typeof ProfileUpdatePatch.Type;

export const ProfileUpdateInput = Schema.Struct({
  id: ProfileId,
  patch: ProfileUpdatePatch,
});
export type ProfileUpdateInput = typeof ProfileUpdateInput.Type;

export const ProfileIdInput = Schema.Struct({
  id: ProfileId,
});
export type ProfileIdInput = typeof ProfileIdInput.Type;

export const ProfileDeleteInput = Schema.Struct({
  id: ProfileId,
  removeData: Schema.optionalKey(Schema.Boolean),
});
export type ProfileDeleteInput = typeof ProfileDeleteInput.Type;

export const ProfileSetPasswordInput = Schema.Union([
  Schema.Struct({
    id: ProfileId,
    username: TrimmedNonEmptyString.check(Schema.isMaxLength(64)),
    password: TrimmedNonEmptyString.check(Schema.isMinLength(4), Schema.isMaxLength(256)),
  }),
  Schema.Struct({
    id: ProfileId,
    clear: Schema.Literal(true),
  }),
]);
export type ProfileSetPasswordInput = typeof ProfileSetPasswordInput.Type;

export const ProfileCreatePairingLinkResult = Schema.Struct({
  pairingUrl: TrimmedNonEmptyString,
  token: TrimmedNonEmptyString,
  expiresAt: Schema.DateTimeUtc,
});
export type ProfileCreatePairingLinkResult = typeof ProfileCreatePairingLinkResult.Type;

export const ProfileBrowserHostSessionResult = Schema.Struct({
  profileId: ProfileId,
  environmentId: EnvironmentId,
  httpBaseUrl: TrimmedNonEmptyString,
  accessToken: TrimmedNonEmptyString,
  expiresAt: Schema.DateTimeUtc,
});
export type ProfileBrowserHostSessionResult = typeof ProfileBrowserHostSessionResult.Type;

export class ProfileRpcError extends Schema.TaggedError<ProfileRpcError>()("ProfileRpcError", {
  message: Schema.String,
}) {}
