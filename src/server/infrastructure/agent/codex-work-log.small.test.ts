import { describe, expect, test } from "bun:test";

import { parseWorkLogLine } from "@/server/infrastructure/agent/work-log-lines";

const AT = "2027-01-02T03:04:05.000Z";
const read = (event: unknown, added: object = {}) =>
  parseWorkLogLine(
    JSON.stringify({
      ...(typeof event === "object" ? event : {}),
      written_at: AT,
      launch_id: "afk-1",
      ...added,
    }),
    7,
  );
const COMMAND = {
  id: "item_1",
  type: "command_execution",
  command: "/bin/zsh -c 'cat a'",
  aggregated_output: "a\n",
  exit_code: 0,
};
const MCP_CALL = {
  id: "item_2",
  type: "mcp_tool_call",
  server: "afk-github",
  tool: "get_issue",
  arguments: { number: 1 },
  result: { content: [{ type: "text", text: "Title" }, { type: "image" }] },
  error: null,
  status: "completed",
};
const completed = (item: object) => ({ type: "item.completed", item });

describe("the lines of codex in the work log", () => {
  test("starts a launch at the start of the session", () => {
    expect(
      read({
        type: "thread.started",
        thread_id: "01a2d401-670f-7fb1-9e11-4d66137dbd17",
      }),
    ).toEqual([
      {
        kind: "launch",
        entryId: "7:0",
        at: AT,
        label: null,
        marked: false,
        launchKey: null,
      },
    ]);
  });

  test("shows a command as a call of the shell", () => {
    expect(read({ type: "item.started", item: COMMAND })).toEqual([
      {
        kind: "tool_use",
        entryId: "7:0",
        at: AT,
        id: "afk-1:item_1",
        name: "Bash",
        input: { command: "cat a" },
        parentId: null,
      },
    ]);
  });

  test.each([
    ["/bin/zsh -c ls", "ls"],
    ['/bin/zsh -lc "it\'s"', '"it\'s"'],
    ["ls", "ls"],
  ])("takes the shell off %p", (command, shown) => {
    expect(
      read({ type: "item.started", item: { ...COMMAND, command } }),
    ).toEqual([expect.objectContaining({ input: { command: shown } })]);
  });

  test("joins the output of a command to its call", () => {
    expect(read(completed(COMMAND))).toEqual([
      {
        kind: "tool_result",
        id: "afk-1:item_1",
        content: "a\n",
        error: false,
      },
    ]);
  });

  test("marks a command that failed", () => {
    expect(read(completed({ ...COMMAND, exit_code: 1 }))).toEqual([
      expect.objectContaining({ error: true }),
    ]);
  });

  test("shows a search of the Web as a call of the tool of claude", () => {
    const search = {
      id: "item_4",
      type: "web_search",
      call_id: "ws_1",
      query: "bun release notes",
      action: { type: "search", query: "bun release notes" },
    };
    expect(read(completed(search))).toEqual([
      {
        kind: "tool_use",
        entryId: "7:0",
        at: AT,
        id: "afk-1:item_4",
        name: "WebSearch",
        input: { query: "bun release notes" },
        parentId: null,
      },
      { kind: "tool_result", id: "afk-1:item_4", content: "", error: false },
    ]);
  });

  describe("a change of files", () => {
    const CHANGE = {
      id: "item_3",
      type: "file_change",
      changes: [
        { path: "/work/new.ts", kind: "add" },
        { path: "/work/old.ts", kind: "update" },
      ],
      status: "completed",
    };
    const call = (index: number, name: string, file_path: string) =>
      ({
        kind: "tool_use",
        entryId: "7:0",
        at: AT,
        id: `afk-1:item_3:${index}`,
        name,
        input: { file_path },
        parentId: null,
      }) as const;
    const result = (index: number, error: boolean) =>
      ({
        kind: "tool_result",
        id: `afk-1:item_3:${index}`,
        content: "",
        error,
      }) as const;

    test("shows each file as a call of the tool of claude", () => {
      expect(read(completed(CHANGE))).toEqual([
        call(0, "Write", "/work/new.ts"),
        result(0, false),
        call(1, "Edit", "/work/old.ts"),
        result(1, false),
      ]);
    });

    test("marks each file of a change that failed", () => {
      const lines = read(completed({ ...CHANGE, status: "failed" }));

      expect(lines.filter(({ kind }) => kind === "tool_result")).toEqual([
        result(0, true),
        result(1, true),
      ]);
    });

    test("waits for the end of the change", () => {
      expect(read({ type: "item.started", item: CHANGE })).toEqual([]);
    });
  });

  test("names a call of an MCP server as claude does", () => {
    expect(read({ type: "item.started", item: MCP_CALL })).toEqual([
      expect.objectContaining({
        name: "mcp__afk-github__get_issue",
        input: { number: 1 },
      }),
    ]);
  });

  test("keeps the text of the answer of an MCP server", () => {
    expect(read(completed(MCP_CALL))).toEqual([
      {
        kind: "tool_result",
        id: "afk-1:item_2",
        content: ["Title", null],
        error: false,
      },
    ]);
  });

  test("keeps the message of a call that failed", () => {
    expect(
      read(
        completed({
          ...MCP_CALL,
          result: null,
          error: { message: "gone" },
          status: "failed",
        }),
      ),
    ).toEqual([expect.objectContaining({ content: "gone", error: true })]);
  });

  test("shows an empty answer when a call has neither", () => {
    expect(read(completed({ ...MCP_CALL, result: null }))).toEqual([
      expect.objectContaining({ content: [] }),
    ]);
  });

  test.each([
    ["agent_message", "text"],
    ["reasoning", "thinking"],
  ])("shows a %s", (type, kind) => {
    expect(read(completed({ id: "item_3", type, text: "Hm." }))).toEqual([
      expect.objectContaining({ kind, text: "Hm.", nested: false }),
    ]);
  });

  test.each([
    [
      { type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } },
      true,
    ],
    [{ type: "turn.failed", error: { message: "no" } }, false],
  ])("ends the launch", (event, ok) => {
    expect(read(event)).toEqual([{ kind: "end", entryId: "7:0", at: AT, ok }]);
  });

  test.each([
    { type: "turn.started" },
    { type: "item.started", item: { id: "item_4", type: "todo_list" } },
    completed({ id: "item_4", type: "todo_list" }),
  ])("skips a line that says nothing to the reader", (event) => {
    expect(read(event)).toEqual([]);
  });

  test("skips a line that the factory did not write", () => {
    expect(
      read(
        {
          type: "thread.started",
          thread_id: "01a2d401-670f-7fb1-9e11-4d66137dbd17",
        },
        { launch_id: "" },
      ),
    ).toEqual([]);
  });
});
