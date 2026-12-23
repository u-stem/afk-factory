import { describe, expect, test } from "bun:test";

import {
  assistantToolOf,
  hasOnlyAssistantTools,
} from "@/server/domain/assistant-tools";
import type { InitEvent } from "@/server/domain/extension";

const INIT: InitEvent = {
  tools: [
    "mcp__afk-assistant__search_docs",
    "mcp__afk-assistant__read_doc",
    "mcp__afk-assistant__read_work_item",
  ],
  mcpServers: ["afk-assistant"],
  plugins: [],
  skills: [],
  agents: ["Explore"],
  permissionMode: "dontAsk",
};

describe("hasOnlyAssistantTools", () => {
  test("accepts exactly the three reading tools", () => {
    expect(hasOnlyAssistantTools(INIT)).toBe(true);
  });

  test("accepts a plugin that Claude Code adds by itself", () => {
    expect(
      hasOnlyAssistantTools({ ...INIT, plugins: ["cc-plugin-easel"] }),
    ).toBe(true);
  });

  test.each([
    ["a tool that reads files", { tools: [...INIT.tools, "Read"] }],
    ["a shell", { tools: [...INIT.tools, "Bash"] }],
    ["a network tool", { tools: [...INIT.tools, "WebFetch"] }],
    ["a tool of another server", { tools: [...INIT.tools, "mcp__mail__send"] }],
    ["a missing tool", { tools: INIT.tools.slice(1) }],
    ["a server of the user", { mcpServers: ["afk-assistant", "mail"] }],
    ["a missing server", { mcpServers: [] }],
    ["a plugin of the user", { plugins: ["superpowers"] }],
    ["another permission mode", { permissionMode: "bypassPermissions" }],
  ])("refuses a launch that has %s", (_case, overrides) => {
    expect(hasOnlyAssistantTools({ ...INIT, ...overrides })).toBe(false);
  });
});

describe("assistantToolOf", () => {
  test.each([
    ["mcp__afk-assistant__read_doc", "read_doc"],
    ["read_doc", undefined],
    ["mcp__mail__read_doc", undefined],
  ] as const)("finds the tool behind the name (%s)", (name, tool) => {
    expect(assistantToolOf(name)).toBe(tool);
  });
});
