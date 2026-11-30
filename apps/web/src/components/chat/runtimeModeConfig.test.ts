import { describe, expect, it } from "vite-plus/test";

import {
  draftRuntimeModeLimitsInstance,
  draftSupportedRuntimeModes,
  resolveCompatibleRuntimeMode,
  resolveRuntimeModeOptions,
  runtimeModeOptions,
} from "./runtimeModeConfig";

describe("draftSupportedRuntimeModes", () => {
  const supervisedOnly = {
    instanceId: "fx",
    supportedRuntimeModes: ["approval-required"],
  } as const;
  const noAuto = {
    instanceId: "muse",
    supportedRuntimeModes: ["approval-required", "full-access"],
  } as const;
  const everyMode = { instanceId: "codex" };
  const providers = [supervisedOnly, noAuto, everyMode];

  it.each([
    { label: "one provider that supports it", selections: [supervisedOnly, noAuto] },
    { label: "a provider that reports no modes", selections: [supervisedOnly, everyMode] },
  ])("shows Full access when a multi-model draft includes $label", ({ selections }) => {
    const modes = draftSupportedRuntimeModes(
      supervisedOnly.supportedRuntimeModes,
      selections,
      providers,
    );
    expect(resolveCompatibleRuntimeMode("full-access", modes).mode).toBe("full-access");
  });

  // The fork keeps the chosen mode and reports the incompatibility instead of substituting one.
  it("keeps a mode no selected provider can run, and offers only the supported ones", () => {
    const modes = draftSupportedRuntimeModes(undefined, [supervisedOnly, noAuto], providers);
    const resolved = resolveCompatibleRuntimeMode("auto", modes);
    expect(resolved.mode).toBe("auto");
    expect(resolved.modes).toEqual(["approval-required", "full-access"]);
  });
});

describe("draftRuntimeModeLimitsInstance", () => {
  const claude = { instanceId: "claude" };
  const codex = { instanceId: "codex" };

  it.each([
    { label: "no multi-model selection", selections: null, expected: "active" },
    { label: "an empty multi-model selection", selections: [], expected: "active" },
    { label: "one selected model", selections: [claude], expected: "claude" },
    { label: "models that share one provider", selections: [claude, claude], expected: "claude" },
    { label: "models on different providers", selections: [claude, codex], expected: undefined },
  ])("checks the limits of the provider every thread uses: $label", ({ selections, expected }) => {
    expect(draftRuntimeModeLimitsInstance("active", selections)).toBe(expected);
  });
});

describe("resolveRuntimeModeOptions", () => {
  it("keeps a mode the provider cannot run in this folder listed, disabled with the reason", () => {
    const options = resolveRuntimeModeOptions(runtimeModeOptions, undefined, undefined, [
      { mode: "auto", reason: "project-settings" },
    ]);
    expect(options.map((option) => [option.mode, option.disabledReason])).toEqual([
      ["approval-required", undefined],
      ["auto-accept-edits", undefined],
      ["auto", "This project's Claude settings turn auto mode off."],
      ["full-access", undefined],
    ]);
  });
});
