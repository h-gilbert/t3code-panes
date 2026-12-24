import { expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import * as Tool from "effect/ai/Tool";

import {
  advertisedJsonSchema,
  COMPACT_MCP_TOOL_LIST_MAX_JSON_BYTES,
  COMPACT_MCP_TOOL_MAX_JSON_BYTES,
  COMPACT_MCP_TOOL_MAX_PARAMS_BYTES,
  compactMcpToolForSizeBudget,
  compactMcpToolsForSizeBudget,
  compactToolsListResponseText,
  mcpToolWireBytes,
} from "./advertisedJsonSchema.ts";
import { EnvironmentToolkit } from "./toolkits/environment/tools.ts";
import { OrchestratorToolkit } from "./toolkits/orchestrator/tools.ts";
import { PreviewToolkit } from "./toolkits/preview/tools.ts";
import { ProjectToolkit } from "./toolkits/project/tools.ts";
import { ThreadToolkit } from "./toolkits/thread/tools.ts";
import { ThemeToolkit } from "./toolkits/theme/tools.ts";

it("drops JSON noise, flattens annotation allOf, merges tagged & range unions, and keeps null where required", () => {
  const Every = Schema.Struct({ ms: Schema.Int });
  const tool = Tool.make("example", {
    parameters: Schema.Struct({
      threadId: Schema.optional(Schema.NullOr(Schema.String)),
      beforeRunId: Schema.NullOr(Schema.String),
      limit: Schema.optional(Schema.Int),
      every: Schema.Union([Every, Schema.fromJsonString(Every)]),
      tabId: Schema.optional(Schema.String.check(Schema.isNonEmpty())).annotateKey({
        description: "Exact browser tab id.",
      }),
      sizeBytes: Schema.Union([
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 })),
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 })),
      ]),
      filter: Schema.Union([
        Schema.Struct({
          op: Schema.Literals(["equals", "startsWith"]),
          path: Schema.String,
          value: Schema.String,
        }),
        Schema.Struct({
          op: Schema.Literal("exists"),
          path: Schema.String,
        }),
      ]),
      target: Schema.optional(
        Schema.NullOr(
          Schema.Union([
            Schema.Struct({ kind: Schema.Literal("url"), url: Schema.String }),
            Schema.Struct({ kind: Schema.Literal("number"), number: Schema.Int }),
          ]),
        ),
      ),
    }),
  });

  expect(advertisedJsonSchema(tool)).toEqual({
    type: "object",
    properties: {
      threadId: { type: "string" },
      beforeRunId: { anyOf: [{ type: "string" }, { type: "null" }] },
      limit: { type: "integer" },
      every: { type: "object", properties: { ms: { type: "integer" } }, required: ["ms"] },
      tabId: { type: "string", minLength: 1, description: "Exact browser tab id." },
      sizeBytes: { type: "integer", minimum: 0, maximum: 50 },
      filter: {
        type: "object",
        properties: {
          op: { type: "string", enum: ["equals", "startsWith", "exists"] },
          path: { type: "string" },
          value: { type: "string" },
        },
        required: ["op", "path"],
      },
      target: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["url", "number"] },
          url: { type: "string" },
          number: { type: "integer" },
        },
        required: ["kind"],
      },
    },
    required: ["beforeRunId", "every", "sizeBytes", "filter"],
  });
});

it("advertises only string enum values, which Gemini requires", () => {
  const enumValues: Array<unknown> = [];
  const collect = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(collect);
    if (typeof node !== "object" || node === null) return;
    for (const [key, value] of Object.entries(node)) {
      if (key === "enum" && Array.isArray(value)) enumValues.push(...value);
      else collect(value);
    }
  };
  collect(advertisedJsonSchema(ThemeToolkit.tools.t3_theme_set));

  expect(enumValues.filter((value) => typeof value !== "string")).toEqual([]);
});

it("compacts oversized tools under Antigravity's per-tool byte budget without altering small tools", () => {
  const oversizedTools = [
    PreviewToolkit.tools.preview_open,
    PreviewToolkit.tools.preview_navigate,
    PreviewToolkit.tools.preview_act,
    OrchestratorToolkit.tools.schedule_task,
    ProjectToolkit.tools.t3_thread_launch,
    EnvironmentToolkit.tools.t3_settings_update,
    OrchestratorToolkit.tools.request_secret,
  ];
  for (const tool of oversizedTools) {
    const raw = {
      name: tool.name,
      description: Tool.getDescription(tool),
      inputSchema: advertisedJsonSchema(tool),
    };
    const compacted = compactMcpToolForSizeBudget(raw);
    const { total: totalBytes, params: paramsBytes } = mcpToolWireBytes(compacted);
    expect(totalBytes, `${tool.name} total bytes`).toBeLessThanOrEqual(
      COMPACT_MCP_TOOL_MAX_JSON_BYTES,
    );
    expect(paramsBytes, `${tool.name} params bytes`).toBeLessThanOrEqual(
      COMPACT_MCP_TOOL_MAX_PARAMS_BYTES,
    );
    // Only a description longer than the budget allows loses its end.
    const kept = (compacted.description ?? "").replace(/…$/u, "");
    expect(raw.description?.startsWith(kept), `${tool.name} keeps a description prefix`).toBe(true);
    expect(kept.length, `${tool.name} keeps most of its description`).toBeGreaterThanOrEqual(
      Math.floor((raw.description?.length ?? 0) * 0.8),
    );
    const compactedProps = (compacted.inputSchema as { properties?: Record<string, unknown> })
      .properties;
    const rawProps = (raw.inputSchema as { properties?: Record<string, unknown> }).properties;
    expect(Object.keys(compactedProps ?? {}), `${tool.name} keeps all top-level keys`).toEqual(
      Object.keys(rawProps ?? {}),
    );
  }

  const small = {
    name: PreviewToolkit.tools.preview_status.name,
    description: Tool.getDescription(PreviewToolkit.tools.preview_status),
    inputSchema: advertisedJsonSchema(PreviewToolkit.tools.preview_status),
  };
  expect(compactMcpToolForSizeBudget(small)).toBe(small);

  // Also handles SSE-framed tools/list responses and leaves non-list responses alone.
  const sse = `data: ${JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    result: {
      tools: [
        {
          name: PreviewToolkit.tools.preview_open.name,
          description: Tool.getDescription(PreviewToolkit.tools.preview_open),
          inputSchema: advertisedJsonSchema(PreviewToolkit.tools.preview_open),
        },
      ],
    },
  })}\n\n`;
  const rewritten = compactToolsListResponseText(sse);
  expect(rewritten).toBeDefined();
  const parsed = JSON.parse(rewritten!.replace(/^data: /u, "").trim()) as {
    result: { tools: Array<{ name: string; description: string; inputSchema: unknown }> };
  };
  expect(parsed.result.tools[0]?.name).toBe("preview_open");
  expect(mcpToolWireBytes(parsed.result.tools[0]!).total).toBeLessThanOrEqual(
    COMPACT_MCP_TOOL_MAX_JSON_BYTES,
  );
  expect(
    compactToolsListResponseText(`data: {"jsonrpc":"2.0","id":2,"result":{"ok":true}}\n\n`),
  ).toBeUndefined();
});

it("compacts an aggregate tools/list under Antigravity's total eager MCP budget", () => {
  const tools = Array.from({ length: 6 }, (_, index) => ({
    name: `tool_${index}`,
    description: `Keep full top-level description for tool ${index}.`,
    inputSchema: {
      type: "object",
      properties: {
        target: {
          type: "string",
          minLength: 1,
          maxLength: 500,
          description:
            `Verbose parameter guidance that repeats the top-level summary for tool ${index}. `.repeat(
              4,
            ),
        },
        flag: { type: "boolean", description: "Short hint." },
      },
      required: ["target"],
    },
  }));
  const rawTotal = tools.reduce((sum, tool) => sum + mcpToolWireBytes(tool).total, 0);
  const targetBudget = Math.floor(rawTotal * 0.55);

  const compacted = compactMcpToolsForSizeBudget(tools, { maxListBytes: targetBudget });
  const compactedTotal = compacted.reduce((sum, tool) => sum + mcpToolWireBytes(tool).total, 0);

  expect(compactedTotal).toBeLessThanOrEqual(targetBudget);
  expect(compacted.map((tool) => tool.description)).toEqual(tools.map((tool) => tool.description));
  for (const tool of compacted) {
    const props = (tool.inputSchema as { properties: Record<string, unknown> }).properties;
    expect(Object.keys(props)).toEqual(["target", "flag"]);
  }
  expect(
    compactMcpToolsForSizeBudget(tools, { maxListBytes: COMPACT_MCP_TOOL_LIST_MAX_JSON_BYTES }),
  ).toBe(tools);
});

const advertisedOptions = (
  tool: Parameters<typeof advertisedJsonSchema>[0],
  path: ReadonlyArray<string>,
) => {
  let node: unknown = advertisedJsonSchema(tool);
  for (const key of path) {
    node =
      typeof node === "object" && node !== null && "properties" in node
        ? (node as { properties?: Record<string, unknown> }).properties?.[key]
        : undefined;
  }
  return node;
};

const optionObjectMap = {
  type: "object",
  additionalProperties: { anyOf: [{ type: "string" }, { type: "boolean" }] },
};

it("advertises target.options and modelSelection.options as an object map, not an array-or-object union", () => {
  const delegate = advertisedOptions(OrchestratorToolkit.tools.delegate_task, [
    "target",
    "options",
  ]);
  expect(delegate).toEqual({
    description:
      "Ids vary by provider; see `orchestrator_capabilities`. Given values override inherited. [] or {} clears.",
    ...optionObjectMap,
  });
  expect(delegate).not.toHaveProperty("anyOf");

  for (const tool of [
    ProjectToolkit.tools.t3_thread_launch,
    ThreadToolkit.tools.t3_thread_configure,
  ]) {
    const options = advertisedOptions(tool, ["modelSelection", "options"]);
    expect(options, tool.name).toMatchObject({ type: "object" });
    expect(options, tool.name).not.toHaveProperty("anyOf");
    expect(options, tool.name).not.toHaveProperty("items");
  }
});

it("advertises instanceId as a required string wherever an agent picks a model", () => {
  for (const [tool, key] of [
    [ProjectToolkit.tools.t3_thread_launch, "modelSelection"],
    [ThreadToolkit.tools.t3_thread_configure, "modelSelection"],
    [ProjectToolkit.tools.t3_project_create, "defaultModelSelection"],
    [ProjectToolkit.tools.t3_project_update, "defaultModelSelection"],
  ] as const) {
    const selection = advertisedOptions(tool, [key]);
    expect(selection, tool.name).toMatchObject({
      properties: { instanceId: { type: "string" }, model: { type: "string" } },
      required: ["instanceId", "model"],
    });
    expect(selection, tool.name).not.toHaveProperty("properties.provider");

    const fields: Record<string, Schema.Codec<unknown, unknown>> = tool.parametersSchema.fields;
    const decode = Schema.decodeUnknownSync(Schema.toCodecJson(fields[key]!));
    expect(decode({ provider: "codex", model: "gpt-6-astra" }), tool.name).toEqual({
      instanceId: "codex",
      model: "gpt-6-astra",
    });
  }
});

it("advertises null for t3_queue beforeRunId, which moves a queued message to the end", () => {
  const schema = advertisedJsonSchema(ThreadToolkit.tools.t3_queue) as {
    properties: Record<string, unknown>;
  };
  expect(schema.properties.beforeRunId).toEqual({
    anyOf: [{ type: "string" }, { type: "null" }],
  });
});

it("advertises null for the nested model selection ids t3_thread_import accepts as null", () => {
  expect(
    advertisedOptions(ProjectToolkit.tools.t3_thread_import, ["modelSelection"]),
  ).toMatchObject({
    properties: {
      provider: { anyOf: [{ type: "string" }, { type: "null" }] },
      instanceId: { anyOf: [{ type: "string" }, { type: "null" }] },
      model: { type: "string" },
    },
    required: ["model"],
  });
});
