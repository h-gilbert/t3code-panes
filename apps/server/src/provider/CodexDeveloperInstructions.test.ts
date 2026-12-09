import * as NodeAssert from "node:assert/strict";
import { describe, expect, it } from "vite-plus/test";
import { T3_CODE_BACKGROUND_BROWSER_INSTRUCTIONS } from "./PreviewBrowserInstructions.ts";

describe("Codex tool availability in this fork", () => {
  it.each(["default", "plan"] as const)(
    "keeps background browser guidance with device-only tools in %s mode",
    (_mode) => {
      const instructions = buildCodexAdditionalContext(
        { model: "gpt-6-astra", reasoningEffort: "medium" },
        { browser: false, device: true },
      ).t3_code_tools!.value;
      expect(instructions).toContain(T3_CODE_BACKGROUND_BROWSER_INSTRUCTIONS);
      expect(instructions).toContain("device_open");
      expect(instructions).not.toContain("## T3 Code collaborative browser");
    },
  );
  it("does not advertise device tools when they are unavailable", () => {
    const instructions = buildCodexAdditionalContext(
      { model: "gpt-6-astra", reasoningEffort: "medium" },
      false,
    ).t3_code_tools!.value;
    expect(instructions).toContain(T3_CODE_BACKGROUND_BROWSER_INSTRUCTIONS);
    expect(instructions).not.toContain("device_open");
  });
});
import {
  buildCodexAdditionalContext,
  CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES,
} from "./CodexDeveloperInstructions.ts";

describe("buildCodexAdditionalContext", () => {
  describe.each([
    { model: "custom-model", modelName: "Custom 🦊 Model", reasoningEffort: "xhigh" },
  ])("with runtime $model", (runtime) => {
    it.each([{ browser: true, device: true }])(
      "keeps every entry within Codex's per-entry cap with tools %j",
      (availability) => {
        const context = buildCodexAdditionalContext(runtime, availability);

        for (const [key, entry] of Object.entries(context)) {
          // Codex counts ceil(UTF-8 bytes / 4) tokens, excluding keys and wrappers.
          const bytes = Buffer.byteLength(entry.value, "utf8");
          const limit = CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES;
          NodeAssert.ok(
            bytes <= limit,
            `${key}: ${bytes} UTF-8 bytes exceeds Codex's ${limit}-byte per-entry cap by ${bytes - limit} bytes; split the instructions into separate entries to avoid silent truncation`,
          );
        }
      },
    );
  });
});

describe("Codex orchestration context", () => {
  it("preserves T3-owned delegation and model options", () => {
    const orchestration = Object.entries(buildCodexAdditionalContext({ model: "gpt-6.1-sol" }))
      .filter(([key]) => key.startsWith("t3_code_orchestration_"))
      .map(([, entry]) => entry.value)
      .join("\n");

    NodeAssert.ok(orchestration.includes("explicitly T3-owned work"));
    NodeAssert.ok(orchestration.includes("no requested or inherited model options"));
    NodeAssert.ok(orchestration.includes("inheritedOptions"));
    NodeAssert.ok(orchestration.includes("target.options"));
    NodeAssert.ok(orchestration.includes("Never silently downgrade"));
    NodeAssert.ok(
      orchestration.includes("Every new delegate review or re-check is a new `delegate_task`"),
    );
    NodeAssert.ok(orchestration.includes("never a `t3_thread_send`"));
    // The ACP terminal fallback is ACP-only; Codex agents never need it.
    NodeAssert.ok(!orchestration.includes("acp-mcp-call"));
  });
});
