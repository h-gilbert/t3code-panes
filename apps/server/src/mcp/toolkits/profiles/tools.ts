import { ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  OrchestratorMcpEnvironmentTarget,
  OrchestratorMcpFailure,
} from "@t3tools/contracts/orchestratorMcp";
import {
  ProfileBrowserMode,
  ProfileCreatePairingLinkResult,
  ProfileGitIdentity,
  ProfileId,
  ProfileNetworkMode,
  ProfileProjectAssignment,
  ProfileSlug,
  ProfileSummary,
  ProfilesListResult,
} from "@t3tools/contracts/profiles";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import { SecretRef, TrimmedNonEmptyString, TrimmedString } from "@t3tools/contracts/baseSchemas";
import { ThreadEnvMode } from "@t3tools/contracts/environment";
import * as Schema from "effect/Schema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProfileSupervisor from "../../../profiles/ProfileSupervisor.ts";
import * as SecretRequests from "../../../secrets/SecretRequests.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    ThreadManagement.ThreadManagementService,
    McpInvocationContext.McpInvocationContext,
    ProfileSupervisor.ProfileSupervisor,
    SecretRequests.SecretRequests,
  ],
};

const ProfilesListTool = Tool.make("t3_profiles_list", {
  ...shared,
  description:
    "List collaborator profiles managed by this host, including runtime status, port, URLs, locked projects, login username, and T3 Connect status. Pass `environmentId` to inspect a linked host.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
  }),
  success: ProfilesListResult,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const ProfileManageTool = Tool.make("t3_profile_manage", {
  ...shared,
  description:
    "Control a managed collaborator profile: `start`, `stop`, `restart`, `delete`, `create_pairing_link`, `set_password` (requires `username` and `passwordSecretRef` from `request_secret`), or `clear_password`.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    id: ProfileId,
    action: Schema.Literals([
      "start",
      "stop",
      "restart",
      "delete",
      "create_pairing_link",
      "set_password",
      "clear_password",
    ]),
    removeData: Schema.optionalKey(Schema.Boolean),
    username: Schema.optionalKey(TrimmedNonEmptyString),
    passwordSecretRef: Schema.optionalKey(SecretRef),
  }),
  success: Schema.Struct({
    profile: Schema.optionalKey(ProfileSummary),
    pairingLink: Schema.optionalKey(ProfileCreatePairingLinkResult),
    deleted: Schema.optionalKey(Schema.Boolean),
  }),
}).annotate(Tool.Destructive, true);

const ProfileConfigureTool = Tool.make("t3_profile_configure", {
  ...shared,
  description:
    "Create a collaborator profile (`mode: create`, requires `label`), adopt an existing T3 state directory (`mode: adopt`, requires `baseDir`, preserves its data), or update a profile (`mode: update`, requires `id`).",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    mode: Schema.Literals(["create", "adopt", "update"]),
    id: Schema.optionalKey(ProfileId),
    baseDir: Schema.optionalKey(TrimmedNonEmptyString),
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
  }),
  success: Schema.Struct({
    profile: ProfileSummary,
  }),
}).annotate(Tool.Destructive, true);

export const ProfilesToolkit = Toolkit.make(
  ProfilesListTool,
  ProfileManageTool,
  ProfileConfigureTool,
);
