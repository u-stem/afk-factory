import { describe, expect, test } from "bun:test";

import {
  agentCommandRuns,
  createCommandLog,
} from "@/server/domain/agent-commands";
import type { WorkLogLine } from "@/server/domain/work-log";

function toolUse(
  name: string,
  input: unknown,
  options: { readonly nested?: boolean; readonly id?: string } = {},
): WorkLogLine {
  return {
    kind: "tool_use",
    entryId: "0:0",
    at: null,
    id: options.id ?? "toolu_1",
    name,
    input,
    parentId: options.nested === true ? "toolu_0" : null,
  };
}

function toolResult(id: string, error: boolean): WorkLogLine {
  return { kind: "tool_result", id, content: "out", error };
}

function commandsOf(lines: readonly WorkLogLine[]): readonly string[] {
  return agentCommandRuns(lines).map((run) => run.command);
}

describe("agentCommandRuns", () => {
  test("takes the command of a Bash call", () => {
    expect(commandsOf([toolUse("Bash", { command: "bun test" })])).toEqual([
      "bun test",
    ]);
  });

  test("keeps the order of the calls and the repeated commands", () => {
    expect(
      commandsOf([
        toolUse("Bash", { command: "bun test" }, { id: "a" }),
        toolUse("Bash", { command: "git status" }, { id: "b" }),
        toolUse("Bash", { command: "bun test" }, { id: "c" }),
      ]),
    ).toEqual(["bun test", "git status", "bun test"]);
  });

  test("takes the command of a call inside a subagent", () => {
    expect(
      commandsOf([toolUse("Bash", { command: "bun test" }, { nested: true })]),
    ).toEqual(["bun test"]);
  });

  test("leaves out the calls of the other tools", () => {
    expect(commandsOf([toolUse("Read", { command: "bun test" })])).toEqual([]);
  });

  test.each([
    ["no input", undefined],
    ["an input that is not an object", "bun test"],
    ["an input that is null", null],
    ["an input without a command", { description: "run" }],
    ["a command that is not a string", { command: 1 }],
    ["a command that is blank", { command: "  " }],
  ])("leaves out a Bash call with %s", (_case, input) => {
    expect(commandsOf([toolUse("Bash", input)])).toEqual([]);
  });

  test("leaves out the lines that are not calls", () => {
    expect(
      commandsOf([
        { kind: "text", entryId: "0:0", at: null, text: "x", nested: false },
        toolResult("toolu_1", false),
      ]),
    ).toEqual([]);
  });

  test("marks a call whose result is not an error as passed", () => {
    expect(
      agentCommandRuns([
        toolUse("Bash", { command: "bun test" }),
        toolResult("toolu_1", false),
      ]),
    ).toEqual([{ command: "bun test", outcome: "passed" }]);
  });

  test("marks a call whose result is an error as failed", () => {
    expect(
      agentCommandRuns([
        toolUse("Bash", { command: "bun test" }),
        toolResult("toolu_1", true),
      ]),
    ).toEqual([{ command: "bun test", outcome: "failed" }]);
  });

  test("marks a call without a result as unknown", () => {
    expect(
      agentCommandRuns([toolUse("Bash", { command: "bun test" })]),
    ).toEqual([{ command: "bun test", outcome: "unknown" }]);
  });

  test("joins a result to the call with the same id", () => {
    expect(
      agentCommandRuns([
        toolUse("Bash", { command: "bun test" }, { id: "a" }),
        toolUse("Bash", { command: "bun lint" }, { id: "b" }),
        toolResult("b", true),
        toolResult("a", false),
      ]),
    ).toEqual([
      { command: "bun test", outcome: "passed" },
      { command: "bun lint", outcome: "failed" },
    ]);
  });
});

// 動かして、結果を返した呼び出しの2行。呼び出しの ID は、呼ぶたびに変える。
let calls = 0;
function called(command: string, error: boolean): readonly WorkLogLine[] {
  calls += 1;
  const id = `call_${calls}`;
  return [toolUse("Bash", { command }, { id }), toolResult(id, error)];
}

describe("createCommandLog", () => {
  test("starts without a command", () => {
    expect(createCommandLog().commands()).toEqual([]);
  });

  test("keeps the command with the count and the result of the last call", () => {
    const log = createCommandLog();
    log.add([...called("bun test", true), ...called("bun test", false)], true);

    expect(log.commands()).toEqual([
      { command: "bun test", count: 2, outcome: "passed", current: true },
    ]);
  });

  test("puts the command that ran last at the end", () => {
    const log = createCommandLog();
    log.add(
      [
        ...called("bun test", false),
        ...called("bun lint", false),
        ...called("bun test", false),
      ],
      true,
    );

    expect(log.commands().map((one) => one.command)).toEqual([
      "bun lint",
      "bun test",
    ]);
  });

  test("counts the calls of the runs that were added before", () => {
    const log = createCommandLog();
    log.add(called("bun test", false), false);
    log.add(called("bun test", false), true);

    expect(log.commands()).toEqual([
      { command: "bun test", count: 2, outcome: "passed", current: true },
    ]);
  });

  test("tells a command that only an earlier run ran", () => {
    const log = createCommandLog();
    log.add(called("bun e2e", false), false);
    log.add(called("bun test", false), true);

    expect(log.commands().map((one) => one.current)).toEqual([false, true]);
  });

  test("counts a command by its first 10,000 characters", () => {
    const log = createCommandLog();
    log.add(
      [
        ...called(`bun ${"a".repeat(20_000)}x`, false),
        ...called(`bun ${"a".repeat(20_000)}y`, false),
      ],
      true,
    );

    expect(log.commands()).toHaveLength(1);
  });

  test("keeps only the first 10,000 characters of a command", () => {
    const log = createCommandLog();
    log.add(called(`bun ${"a".repeat(20_000)}`, false), true);

    expect(log.commands()[0]?.command).toHaveLength(10_000);
  });

  test("says that it could not take them all when the characters pass the limit", () => {
    const log = createCommandLog();
    const lines = Array.from({ length: 150 }, (_, n) =>
      called(`bun x ${"a".repeat(9_000)}${n}`, false),
    ).flat();

    expect(log.add(lines, true)).toBe(false);
  });

  test("counts the characters of a command that is repeated once", () => {
    const log = createCommandLog();
    const lines = Array.from({ length: 200 }, () =>
      called(`bun x ${"a".repeat(9_000)}`, false),
    ).flat();

    expect(log.add(lines, true)).toBe(true);
  });
});
