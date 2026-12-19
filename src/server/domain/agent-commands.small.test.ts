import { describe, expect, test } from "bun:test";

import { agentCommands } from "@/server/domain/agent-commands";
import type { WorkLogLine } from "@/server/domain/work-log";

function toolUse(name: string, input: unknown, nested = false): WorkLogLine {
  return {
    kind: "tool_use",
    entryId: "0:0",
    at: null,
    id: "toolu_1",
    name,
    input,
    nested,
  };
}

describe("agentCommands", () => {
  test("takes the command of a Bash call", () => {
    expect(agentCommands([toolUse("Bash", { command: "bun test" })])).toEqual([
      "bun test",
    ]);
  });

  test("keeps the order of the calls and the repeated commands", () => {
    expect(
      agentCommands([
        toolUse("Bash", { command: "bun test" }),
        toolUse("Bash", { command: "git status" }),
        toolUse("Bash", { command: "bun test" }),
      ]),
    ).toEqual(["bun test", "git status", "bun test"]);
  });

  test("takes the command of a call inside a subagent", () => {
    expect(
      agentCommands([toolUse("Bash", { command: "bun test" }, true)]),
    ).toEqual(["bun test"]);
  });

  test("leaves out the calls of the other tools", () => {
    expect(agentCommands([toolUse("Read", { command: "bun test" })])).toEqual(
      [],
    );
  });

  test.each([
    ["no input", undefined],
    ["an input that is not an object", "bun test"],
    ["an input that is null", null],
    ["an input without a command", { description: "run" }],
    ["a command that is not a string", { command: 1 }],
    ["a command that is blank", { command: "  " }],
  ])("leaves out a Bash call with %s", (_case, input) => {
    expect(agentCommands([toolUse("Bash", input)])).toEqual([]);
  });

  test("leaves out the lines that are not calls", () => {
    expect(
      agentCommands([
        { kind: "text", entryId: "0:0", at: null, text: "x", nested: false },
        { kind: "tool_result", id: "toolu_1", content: "ok", error: false },
      ]),
    ).toEqual([]);
  });
});
