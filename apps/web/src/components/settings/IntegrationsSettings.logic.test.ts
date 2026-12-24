import { describe, expect, it, vi } from "vite-plus/test";

import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { clearBrowserProfileData, removeBrowserProfileCredentials } from "./IntegrationsSettings";

const environmentId = "environment-a" as EnvironmentId;

const secondEnvironmentId = "environment-b" as EnvironmentId;

describe("clearBrowserProfileData with server browsers", () => {
  it("clears server-hosted profiles without a desktop bridge", async () => {
    const clear = vi.fn().mockResolvedValue(undefined);
    await clearBrowserProfileData(null, [environmentId, secondEnvironmentId], "profile-a", {
      environmentIds: [secondEnvironmentId],
      clear,
    });
    expect(clear).toHaveBeenCalledExactlyOnceWith(secondEnvironmentId, "profile-a");
  });

  it("clears both copies and fails when the server copy fails", async () => {
    const bridge = {
      clearCookies: vi.fn().mockResolvedValue(undefined),
      clearCache: vi.fn().mockResolvedValue(undefined),
    };
    const failure = new Error("server failed");
    await expect(
      clearBrowserProfileData(bridge, [environmentId], "profile-a", {
        environmentIds: [environmentId],
        clear: vi.fn().mockRejectedValue(failure),
      }),
    ).rejects.toBe(failure);
    expect(bridge.clearCookies).toHaveBeenCalledWith(environmentId, "profile-a");
  });
});

describe("removeBrowserProfileCredentials", () => {
  it("deletes only the managed profile's logins, keeping legacy names and other profiles", async () => {
    const base = {
      environmentId,
      origin: "https://example.com",
      username: "user",
      updatedAt: "2026-01-01T00:00:00Z",
    };
    const remove = vi.fn().mockResolvedValue(undefined);
    await removeBrowserProfileCredentials(
      {
        list: async () => [
          { ...base, id: "legacy", profile: "work" },
          { ...base, id: "managed", profile: null, profileId: "work" },
          { ...base, id: "other", profile: null, profileId: "other" },
        ],
        delete: remove,
      },
      "work",
    );
    expect(remove.mock.calls).toEqual([["managed"]]);
  });
});
