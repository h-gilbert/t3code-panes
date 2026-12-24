import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { resolveHostedBrowserPartitionEnvironmentId } from "./hostedBrowserPartition";

const jeffId = EnvironmentId.make("env-jeff");
const fredId = EnvironmentId.make("env-fred");
const emileId = EnvironmentId.make("env-emile");

describe("resolveHostedBrowserPartitionEnvironmentId", () => {
  it("shares the host partition when partitionIsolation is host or omitted", () => {
    expect(
      resolveHostedBrowserPartitionEnvironmentId({
        threadEnvironmentId: fredId,
        primaryEnvironmentId: jeffId,
        serverDriven: true,
        hostEnvironmentId: jeffId,
        partitionIsolation: "host",
      }),
    ).toBe(jeffId);

    expect(
      resolveHostedBrowserPartitionEnvironmentId({
        threadEnvironmentId: fredId,
        primaryEnvironmentId: jeffId,
        serverDriven: true,
        hostEnvironmentId: jeffId,
        partitionIsolation: undefined,
      }),
    ).toBe(jeffId);
  });

  it("isolates managed profile tabs to the profile's own environmentId", () => {
    expect(
      resolveHostedBrowserPartitionEnvironmentId({
        threadEnvironmentId: emileId,
        primaryEnvironmentId: jeffId,
        serverDriven: true,
        hostEnvironmentId: jeffId,
        partitionIsolation: "environment",
      }),
    ).toBe(emileId);
  });
});
