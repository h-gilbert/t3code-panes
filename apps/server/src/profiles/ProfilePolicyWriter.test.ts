import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { IsoDateTime } from "@t3tools/contracts/baseSchemas";
import { ManagedPolicyDocument } from "@t3tools/contracts/managedPolicy";
import type { ProfileConfig, ProfileSlug } from "@t3tools/contracts/profiles";
import { ProfileId } from "@t3tools/contracts/profiles";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { buildProfilePolicyDocument } from "./ProfilePolicyWriter.ts";

const decodeStrictPolicy = Schema.decodeUnknownSync(ManagedPolicyDocument, {
  onExcessProperty: "error",
});

function makeProfile(overrides: Partial<ProfileConfig> = {}): ProfileConfig {
  const now = IsoDateTime.make("2026-12-06T00:00:00.000Z");
  return {
    id: ProfileId.make("profile-1"),
    slug: "emile" as ProfileSlug,
    label: "TRAIND (Jeff)",
    baseDir: "/tmp/t3-emile",
    adopted: true,
    port: 3774,
    autoStart: true,
    networkMode: "loopback",
    browserMode: "desktop-isolated",
    projectsLocked: true,
    projects: [{ title: "TRAIND", workspaceRoot: "/tmp/traind" }],
    allowedDrivers: ["claudeAgent", "codex", "antigravity"].map((driver) =>
      ProviderDriverKind.make(driver),
    ),
    defaultModelSelection: null,
    maxRuntimeMode: "full-access",
    defaultThreadEnvMode: "worktree",
    gitIdentity: {
      authorName: "Emile",
      authorEmail: "209895973+esiersjamieson@users.noreply.github.com",
    },
    instructions: "Work only on TRAIND repos.",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("ProfilePolicyWriter", () => {
  it("builds a strict ManagedPolicyDocument isolating browser partitions, projects, and nested profiles", () => {
    const document = buildProfilePolicyDocument({
      profile: makeProfile(),
      hostEnvironmentId: "host-jeff",
      hostOrganizationLabel: "Jeff",
    });

    const decoded = decodeStrictPolicy(document);
    expect(decoded.organization).toBe("Jeff");
    expect(decoded.settings?.browserHostEnvironmentId).toEqual({
      value: "host-jeff",
      locked: true,
    });
    expect(decoded.settings?.browserHostPartitionIsolation).toEqual({
      value: "environment",
      locked: true,
    });
    expect(decoded.settings?.profileInstructions).toEqual({
      value: "Work only on TRAIND repos.",
      locked: true,
    });
    expect(decoded.limits?.projectsLocked).toBe(true);
    expect(decoded.limits?.profiles).toBe(false);
    expect(decoded.limits?.browserCookieImport).toBe(false);
    expect(decoded.limits?.updates).toEqual({ mode: "off" });
    expect(decoded.limits?.providers?.allowedDrivers).toEqual([
      "claudeAgent",
      "codex",
      "antigravity",
    ]);
  });

  it("sets browserHostEnvironmentId to null when headless mode is selected", () => {
    const document = buildProfilePolicyDocument({
      profile: makeProfile({ browserMode: "headless", allowedDrivers: [], maxRuntimeMode: null }),
      hostEnvironmentId: "host-jeff",
      hostOrganizationLabel: "Jeff",
    });

    const decoded = decodeStrictPolicy(document);
    expect(decoded.settings?.browserHostEnvironmentId).toEqual({ value: null, locked: true });
    expect(decoded.limits?.providers).toBeUndefined();
    expect(decoded.limits?.maxRuntimeMode).toBeUndefined();
  });
});
