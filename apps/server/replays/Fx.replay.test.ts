import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Effect from "effect/Effect";
import { describe } from "@effect/vitest";

import { FxOrchestratorReplayHarness } from "../src/orchestration-v2/Adapters/FxAdapter.testkit.ts";
import { itRunsReplayFixtures, runReplayFixture } from "../testkit/ProviderReplayFixtures.ts";

describe("fx replay fixtures", () => {
  // Fx recordings without an explicit mode were recorded in Supervised mode.
  itRunsReplayFixtures("fx", (input) =>
    runReplayFixture({
      ...input,
      buildInput: () => {
        const fixtureInput = input.buildInput();
        return {
          ...fixtureInput,
          runtimeMode: fixtureInput.runtimeMode ?? "approval-required",
        };
      },
      harness: FxOrchestratorReplayHarness,
    }).pipe(Effect.provide(NodeCrypto.layerSecureRandom)),
  );
});
