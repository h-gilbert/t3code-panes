import { AuthStandardClientScopes } from "@t3tools/contracts/auth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ORCHESTRATION_PROTOCOL_VERSION } from "@t3tools/contracts/environment";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as RpcHttp from "../rpc/http.ts";
import type * as RpcSession from "../rpc/session.ts";
import * as ClientCapabilities from "../platform/capabilities.ts";
import * as ManagedRelay from "../relay/managedRelay.ts";
import {
  type ConnectionCatalogEntry,
  type ConnectionRegistration,
  SshConnectionProfile,
} from "./catalog.ts";
import * as ConnectionCredentialStore from "./credentialStore.ts";
import {
  AVAILABLE_CONNECTION_STATE,
  type NetworkStatus,
  type PreparedConnection,
  SshConnectionTarget,
} from "./model.ts";
import * as Onboarding from "./onboarding.ts";
import * as EnvironmentRegistry from "./registry.ts";
import * as EnvironmentSupervisor from "./supervisor.ts";

const layerClientPresentation = Layer.succeed(
  ClientCapabilities.ClientPresentation,
  ClientCapabilities.ClientPresentation.of({
    metadata: {
      label: "T3 Code Test",
      deviceType: "desktop",
      os: "Test OS",
    },
  }),
);

describe("ConnectionOnboarding.upgradeSshToLan", () => {
  const SSH_ENVIRONMENT_ID = EnvironmentId.make("environment-ssh");
  const SSH_TARGET = new SshConnectionTarget({
    environmentId: SSH_ENVIRONMENT_ID,
    connectionId: "ssh:environment-ssh:jeff",
    label: "Jeff",
  });
  const SSH_PROFILE = new SshConnectionProfile({
    connectionId: SSH_TARGET.connectionId,
    environmentId: SSH_ENVIRONMENT_ID,
    label: "Jeff",
    target: { alias: "jeff", hostname: "100.72.44.26", username: "dev", port: 22 },
  });
  const THUMBPRINT = "a".repeat(43);

  const descriptor = (environmentId: string, proofKeyPairing: boolean) => ({
    environmentId: EnvironmentId.make(environmentId),
    label: "Jeff",
    platform: { os: "darwin" as const, arch: "arm64" as const },
    serverVersion: "0.0.0-test",
    orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
    capabilities: {
      repositoryIdentity: true,
      accessTokenRenewal: true,
      ...(proofKeyPairing ? { proofKeyPairing: true } : {}),
    },
  });

  const runUpgrade = (options: {
    readonly calls: Array<{ readonly url: string; readonly body: unknown }>;
    readonly registered: Array<ConnectionRegistration>;
    readonly proofKeyPairing?: boolean;
    readonly lanReachable?: boolean;
    readonly lanAnswersAs?: string;
    readonly tokenRedeemFails?: boolean;
  }) =>
    Effect.gen(function* () {
      const entries = yield* SubscriptionRef.make<
        ReadonlyMap<EnvironmentId, ConnectionCatalogEntry>
      >(
        new Map([
          [
            SSH_ENVIRONMENT_ID,
            {
              target: SSH_TARGET,
              profile: Option.some(SSH_PROFILE),
              enabled: true,
            },
          ],
        ]),
      );
      const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
        target: SSH_TARGET,
        state: yield* SubscriptionRef.make(AVAILABLE_CONNECTION_STATE),
        session: yield* SubscriptionRef.make(Option.none<RpcSession.RpcSession>()),
        prepared: yield* SubscriptionRef.make(
          Option.some<PreparedConnection>({
            environmentId: SSH_ENVIRONMENT_ID,
            label: "Jeff",
            httpBaseUrl: "http://127.0.0.1:62488/",
            socketUrl: "ws://127.0.0.1:62488/ws",
            httpAuthorization: { _tag: "Bearer", token: "ssh-bearer" },
            target: SSH_TARGET,
            descriptor: descriptor("environment-ssh", options.proofKeyPairing ?? true),
          }),
        ),
        connect: Effect.void,
        disconnect: Effect.void,
        retryNow: Effect.void,
      });
      const fetchFn = ((input, init = {}) => {
        const url = String(input);
        const text =
          init.body instanceof Uint8Array ? new TextDecoder().decode(init.body) : init.body;
        const body =
          typeof text === "string" && text.startsWith("{") ? JSON.parse(text) : undefined;
        options.calls.push({ url, body });
        if (url === "http://192.168.1.109:3773/.well-known/t3/environment") {
          if (options.lanReachable === false) {
            return Promise.reject(new Error("connect EHOSTUNREACH"));
          }
          return Promise.resolve(
            Response.json(descriptor(options.lanAnswersAs ?? "environment-ssh", true)),
          );
        }
        if (url === "http://127.0.0.1:62488/api/auth/pairing-token") {
          return Promise.resolve(
            Response.json({
              id: "ssh-link-1",
              credential: "ssh-bound-code",
              expiresAt: "2030-01-01T00:00:00.000Z",
            }),
          );
        }
        if (url === "http://127.0.0.1:62488/api/auth/pairing-links/revoke") {
          return Promise.resolve(Response.json({ revoked: true }));
        }
        if (url === "http://192.168.1.109:3773/oauth/token") {
          if (options.tokenRedeemFails) {
            return Promise.resolve(Response.json({ error: "invalid_grant" }, { status: 401 }));
          }
          return Promise.resolve(
            Response.json({
              access_token: "lan-dpop-token",
              issued_token_type: "urn:ietf:params:oauth:token-type:access_token",
              token_type: "DPoP",
              expires_in: 3600,
              scope: AuthStandardClientScopes.join(" "),
            }),
          );
        }
        return Promise.reject(new Error(`Unexpected request: ${url}`));
      }) satisfies typeof fetch;

      const layer = Onboarding.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            layerClientPresentation,
            RpcHttp.layerRemoteHttpClient(fetchFn),
            Layer.mock(EnvironmentRegistry.EnvironmentRegistry)({
              entries,
              networkStatus: yield* SubscriptionRef.make<NetworkStatus>("online"),
              dismissedSshUpgradeOrigins: () => Effect.succeed(new Set<string>()),
              run: (_environmentId, effect) =>
                effect.pipe(
                  Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
                ),
              register: (registration) =>
                Effect.sync(() => {
                  options.registered.push(registration);
                  return true;
                }),
            }),
            Layer.mock(ClientCapabilities.SshEnvironmentGateway)({}),
            Layer.mock(ConnectionCredentialStore.ConnectionCredentialStore)({}),
          ),
        ),
        Layer.provideMerge(
          Layer.succeed(
            ManagedRelay.ManagedRelayDpopSigner,
            ManagedRelay.ManagedRelayDpopSigner.of({
              thumbprint: Effect.succeed(THUMBPRINT),
              createProof: (proof) => Effect.succeed(`proof:${proof.url}`),
            }),
          ),
        ),
      );
      return yield* Onboarding.ConnectionOnboarding.pipe(
        Effect.flatMap((onboarding) =>
          onboarding.upgradeSshToLan({
            environmentId: SSH_ENVIRONMENT_ID,
            endpoints: [
              { kind: "lan", httpBaseUrl: "http://192.168.1.109:3773/" },
              { kind: "tailnet", httpBaseUrl: "http://100.72.44.26:3773/" },
            ],
          }),
        ),
        Effect.provide(layer),
      );
    });

  it.effect("probes LAN first, mints a proof-key-bound code over SSH, and registers DPoP LAN", () =>
    Effect.gen(function* () {
      const calls: Array<{ readonly url: string; readonly body: unknown }> = [];
      const registered: Array<ConnectionRegistration> = [];
      const upgraded = yield* runUpgrade({ calls, registered });

      expect(upgraded).toBe(true);
      expect(calls.map((call) => call.url)).toEqual([
        "http://192.168.1.109:3773/.well-known/t3/environment",
        "http://127.0.0.1:62488/api/auth/pairing-token",
        "http://192.168.1.109:3773/.well-known/t3/environment",
        "http://192.168.1.109:3773/oauth/token",
      ]);
      expect(calls[1]?.body).toEqual({ proofKeyThumbprint: THUMBPRINT });
      expect(registered).toHaveLength(1);
      expect(registered[0]).toMatchObject({
        credential: { _tag: "DpopConnectionCredential", accessToken: "lan-dpop-token" },
        profile: { httpBaseUrl: "http://192.168.1.109:3773/" },
      });
    }),
  );

  it.effect("mints nothing when the LAN endpoint is unreachable or answers as another host", () =>
    Effect.gen(function* () {
      const unreachableCalls: Array<{ readonly url: string; readonly body: unknown }> = [];
      const unreachableRegistered: Array<ConnectionRegistration> = [];
      expect(
        yield* runUpgrade({
          calls: unreachableCalls,
          registered: unreachableRegistered,
          lanReachable: false,
        }),
      ).toBe(false);
      expect(unreachableCalls.map((call) => call.url)).toEqual([
        "http://192.168.1.109:3773/.well-known/t3/environment",
      ]);
      expect(unreachableRegistered).toEqual([]);

      const mismatchCalls: Array<{ readonly url: string; readonly body: unknown }> = [];
      const mismatchRegistered: Array<ConnectionRegistration> = [];
      expect(
        yield* runUpgrade({
          calls: mismatchCalls,
          registered: mismatchRegistered,
          lanAnswersAs: "different-host",
        }),
      ).toBe(false);
      expect(mismatchCalls.map((call) => call.url)).toEqual([
        "http://192.168.1.109:3773/.well-known/t3/environment",
      ]);
      expect(mismatchRegistered).toEqual([]);
    }),
  );

  it.effect("skips hosts without proofKeyPairing and revokes unused codes on redeem failure", () =>
    Effect.gen(function* () {
      const legacyCalls: Array<{ readonly url: string; readonly body: unknown }> = [];
      expect(
        yield* runUpgrade({ calls: legacyCalls, registered: [], proofKeyPairing: false }),
      ).toBe(false);
      expect(legacyCalls).toEqual([]);

      const redeemFailCalls: Array<{ readonly url: string; readonly body: unknown }> = [];
      const redeemFailRegistered: Array<ConnectionRegistration> = [];
      expect(
        yield* runUpgrade({
          calls: redeemFailCalls,
          registered: redeemFailRegistered,
          tokenRedeemFails: true,
        }),
      ).toBe(false);
      expect(redeemFailCalls.at(-1)).toEqual({
        url: "http://127.0.0.1:62488/api/auth/pairing-links/revoke",
        body: { id: "ssh-link-1" },
      });
      expect(redeemFailRegistered).toEqual([]);
    }),
  );
});
