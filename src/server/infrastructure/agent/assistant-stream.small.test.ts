import { describe, expect, test } from "bun:test";

import { readAssistantLine } from "@/server/infrastructure/agent/assistant-stream";

function delta(value: unknown): unknown {
  return {
    type: "stream_event",
    event: { type: "content_block_delta", index: 0, delta: value },
  };
}

function use(name: string, input: unknown): unknown {
  return {
    type: "assistant",
    message: { content: [{ type: "tool_use", id: "t1", name, input }] },
  };
}

describe("readAssistantLine", () => {
  test("reads the text that is being written", () => {
    expect(
      readAssistantLine(
        JSON.stringify(delta({ type: "text_delta", text: "はい" })),
      ),
    ).toEqual([{ type: "text", text: "はい" }]);
  });

  test.each([
    ["search_docs", { query: "通知" }, { type: "tool", tool: "search_docs" }],
    ["read_doc", { id: "a" }, { type: "tool", tool: "read_doc" }],
    [
      "read_work_item",
      { number: 9 },
      { type: "tool", tool: "read_work_item", number: 9 },
    ],
    [
      "read_work_item",
      { number: "9" },
      { type: "tool", tool: "read_work_item", number: null },
    ],
  ] as const)("reads a call of a tool (%s)", (tool, input, event) => {
    expect(
      readAssistantLine(
        JSON.stringify(use(`mcp__afk-assistant__${tool}`, input)),
      ),
    ).toEqual([event]);
  });

  test.each([
    ["thinking", delta({ type: "thinking_delta", thinking: "…" })],
    [
      "the finished text",
      {
        type: "assistant",
        message: { content: [{ type: "text", text: "a" }] },
      },
    ],
    ["a tool that was not given", use("Read", { file_path: "/etc/passwd" })],
  ])("ignores %s", (_case, line) => {
    expect(readAssistantLine(JSON.stringify(line))).toEqual([]);
  });

  test("ignores a broken line", () => {
    expect(readAssistantLine('{"type":')).toEqual([]);
  });
});
