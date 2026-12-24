import { expect, it } from "@effect/vitest";
import { EnvironmentId, IsoDateTime, SecretRef, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProfileId, ProfileSlug, type ProfileSummary } from "@t3tools/contracts/profiles";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as ProfileSupervisor from "../../../profiles/ProfileSupervisor.ts";
import { PeerForwarding } from "../../../peer/PeerForwarding.ts";
import { SecretRequests } from "../../../secrets/SecretRequests.ts";
import { ThreadManagementService } from "../../../orchestration-v2/ThreadManagementService.ts";
import {
  COMPACT_MCP_TOOL_MAX_JSON_BYTES,
  COMPACT_MCP_TOOL_MAX_PARAMS_BYTES,
  advertisedJsonSchema,
  compactMcpToolForSizeBudget,
  mcpToolWireBytes,
} from "../../advertisedJsonSchema.ts";
import * as Tool from "effect/ai/Tool";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as ProfileHandlers from "./handlers.ts";
import { ProfilesToolkit } from "./tools.ts";

const envId = EnvironmentId.make("host-env");
const profileId = ProfileId.make("profile-emile");
const sampleProfile: ProfileSummary = {
  config: {
    id: profileId,
    slug: ProfileSlug.make("emile"),
    label: "Emile",
    baseDir: "/home/user/.t3-emile",
    adopted: true,
    port: 3774,
    autoStart: true,
    networkMode: "tailscale-lan",
    browserMode: "desktop-isolated",
    projectsLocked: true,
    projects: [],
    allowedDrivers: [],
    defaultModelSelection: null,
    maxRuntimeMode: null,
    defaultThreadEnvMode: "worktree",
    gitIdentity: null,
    instructions: "",
    createdAt: IsoDateTime.make("2026-12-07T00:00:00.000Z"),
    updatedAt: IsoDateTime.make("2026-12-07T00:00:00.000Z"),
  },
  status: "stopped",
  environmentId: EnvironmentId.make("emile-env"),
  pid: null,
  serverVersion: null,
  loopbackUrl: "http://127.0.0.1:3774",
  networkUrls: ["http://100.72.44.26:3774"],
  passwordUsername: null,
  githubAccount: "emile",
  connectLinked: true,
  connectHostname: "emile.t3.codes",
  lastError: null,
  startedAt: null,
};

function makeTestLayer(overrides: {
  readonly scope: McpInvocationContext.McpInvocationScope;
  readonly supervisor?: Partial<ProfileSupervisor.ProfileSupervisor["Service"]>;
  readonly consumedSecrets?: ReadonlyMap<string, string>;
}) {
  const supervisor = Layer.mock(ProfileSupervisor.ProfileSupervisor)({
    list: Effect.succeed([sampleProfile]),
    start: () => Effect.succeed({ ...sampleProfile, status: "running", pid: 4242 }),
    stop: () => Effect.succeed({ ...sampleProfile, status: "stopped", pid: null }),
    restart: () => Effect.succeed({ ...sampleProfile, status: "running", pid: 4243 }),
    remove: () => Effect.void,
    create: (input) =>
      Effect.succeed({
        ...sampleProfile,
        config: { ...sampleProfile.config, label: input.label },
      }),
    adopt: (input) =>
      Effect.succeed({
        ...sampleProfile,
        config: { ...sampleProfile.config, baseDir: input.baseDir, adopted: true },
      }),
    update: (_id, patch) =>
      Effect.succeed({
        ...sampleProfile,
        config: { ...sampleProfile.config, ...patch },
      }),
    setPassword: (input) =>
      Effect.succeed({
        ...sampleProfile,
        passwordUsername: "clear" in input ? null : input.username,
      }),
    createPairingLink: () =>
      Effect.succeed({
        pairingUrl: "https://emile.t3.codes/pair#token=abc",
        token: "abc",
        expiresAt: DateTime.makeUnsafe("2026-12-07T01:00:00.000Z"),
      }),
    ...overrides.supervisor,
  });

  const threads = Layer.mock(ThreadManagementService)({
    getThreadShell: (id) =>
      Effect.succeed(
        liveThreadShell(id, {
          runtimeMode: "full-access",
          interactionMode: "default",
        }),
      ),
  });

  const secrets = Layer.mock(SecretRequests)({
    consume: ({ ref }) => {
      const value = overrides.consumedSecrets?.get(ref);
      return value !== undefined
        ? Effect.succeed(value)
        : Effect.fail(new Error("Unknown secretRef") as never);
    },
  });

  return McpToolAccess.HandlersLayer.layer(ProfileHandlers.layer).pipe(
    Layer.provideMerge(supervisor),
    Layer.provideMerge(threads),
    Layer.provideMerge(secrets),
    Layer.provideMerge(Layer.mock(PeerForwarding)({})),
    Layer.provideMerge(Layer.succeed(McpInvocationContext.McpInvocationContext, overrides.scope)),
  );
}

const fullAccessScope: McpInvocationContext.McpInvocationScope = {
  environmentId: envId,
  requestNamespace: "provider:profiles",
  thread: {
    threadId: ThreadId.make("caller-thread"),
    providerSessionId: "provider:profiles",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
  capabilities: new Set(["orchestration" as const]),
  issuedAt: 0,
};

const readOnlyScope: McpInvocationContext.McpInvocationScope = {
  environmentId: envId,
  requestNamespace: "client:external",
  thread: undefined,
  client: {
    sessionId: "external",
    label: "External",
    access: "read-only",
    linked: false,
  },
  capabilities: new Set(["orchestration" as const]),
  issuedAt: 0,
};

const callTool = <A, E, R>(effect: Effect.Effect<Stream.Stream<A, E, R>, E, R>) =>
  effect.pipe(
    Stream.unwrap,
    Stream.runCollect,
    Effect.map((items) => items.at(-1)!),
  );

it.effect("lists, starts, configures, and mints pairing links for managed profiles", () =>
  Effect.gen(function* () {
    const toolkit = yield* ProfilesToolkit;
    const listed = yield* callTool(toolkit.handle("t3_profiles_list", {}));
    expect(listed.isFailure).toBe(false);
    expect(listed.result).toEqual({ profiles: [sampleProfile] });

    const started = yield* callTool(
      toolkit.handle("t3_profile_manage", {
        id: profileId,
        action: "start",
      }),
    );
    expect(started.isFailure).toBe(false);
    expect((started.result as { readonly profile?: ProfileSummary }).profile?.status).toBe(
      "running",
    );

    const linked = yield* callTool(
      toolkit.handle("t3_profile_manage", {
        id: profileId,
        action: "create_pairing_link",
      }),
    );
    expect(linked.isFailure).toBe(false);
    expect(linked.result).toMatchObject({
      pairingLink: { pairingUrl: "https://emile.t3.codes/pair#token=abc" },
    });

    const adopted = yield* callTool(
      toolkit.handle("t3_profile_configure", {
        mode: "adopt",
        baseDir: "/home/user/.t3-emile",
        label: "Emile",
      }),
    );
    expect(adopted.isFailure).toBe(false);

    const passwordSet = yield* callTool(
      toolkit.handle("t3_profile_manage", {
        id: profileId,
        action: "set_password",
        username: "emile",
        passwordSecretRef: SecretRef.make("sec_123"),
      }),
    );
    expect(passwordSet.isFailure).toBe(false);
    expect(
      (passwordSet.result as { readonly profile?: ProfileSummary }).profile?.passwordUsername,
    ).toBe("emile");
  }).pipe(
    Effect.provide(
      makeTestLayer({
        scope: fullAccessScope,
        consumedSecrets: new Map([["sec_123", "super-secret-pass"]]),
      }),
    ),
  ),
);

it.effect("refuses profile mutations for read-only MCP clients", () =>
  Effect.gen(function* () {
    const toolkit = yield* ProfilesToolkit;
    const listed = yield* callTool(toolkit.handle("t3_profiles_list", {}));
    expect(listed.isFailure).toBe(false);

    const refused = yield* callTool(
      toolkit.handle("t3_profile_manage", {
        id: profileId,
        action: "start",
      }),
    );
    expect(refused.isFailure).toBe(true);
    expect(refused.result).toMatchObject({ code: "capability_denied" });
  }).pipe(Effect.provide(makeTestLayer({ scope: readOnlyScope }))),
);

it("advertises Gemini-safe string enums and stays within compact MCP wire budgets", () => {
  for (const tool of Object.values(ProfilesToolkit.tools)) {
    const raw = {
      name: tool.name,
      description: Tool.getDescription(tool),
      inputSchema: advertisedJsonSchema(tool),
    };
    const compacted = compactMcpToolForSizeBudget(raw);
    const { total, params } = mcpToolWireBytes(compacted);
    expect(total, `${tool.name} compact total bytes`).toBeLessThanOrEqual(
      COMPACT_MCP_TOOL_MAX_JSON_BYTES,
    );
    expect(params, `${tool.name} compact params bytes`).toBeLessThanOrEqual(
      COMPACT_MCP_TOOL_MAX_PARAMS_BYTES,
    );
  }
});
