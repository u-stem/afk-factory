import { describe, expect, test } from "bun:test";

import { createGuardedCallWatcher } from "@/server/infrastructure/agent/guarded-calls";

function use(name: string, id = "t1"): string {
  return JSON.stringify({
    type: "assistant",
    message: { content: [{ type: "tool_use", id, name, input: {} }] },
  });
}

function result(item: object = {}, id = "t1"): string {
  return JSON.stringify({
    type: "user",
    message: {
      content: [{ type: "tool_result", tool_use_id: id, content: "", ...item }],
    },
  });
}

// 行を順に渡し、最後の行の答えを返す。
function watch(...lines: readonly string[]): string | undefined {
  const observe = createGuardedCallWatcher(["Read"]);
  return lines.map(observe).at(-1);
}

describe("createGuardedCallWatcher", () => {
  test("says nothing about an allowed tool", () => {
    expect(watch(use("Read"), result())).toBeUndefined();
  });

  test("says nothing before the result", () => {
    expect(watch(use("Bash"))).toBeUndefined();
  });

  test("says nothing about a call that was denied", () => {
    expect(watch(use("Bash"), result({ is_error: true }))).toBeUndefined();
  });

  test.each([
    ["without a mark", {}],
    ["marked as no error", { is_error: false }],
    ["with a mark of an unknown form", { is_error: "true" }],
  ])("reports another tool whose result is %s", (_case, item) => {
    expect(watch(use("Bash"), result(item))).toBe(
      "a tool that this launch may not call ran: Bash",
    );
  });

  test("tells the calls apart by their ids", () => {
    expect(
      watch(use("Bash", "t1"), use("Read", "t2"), result({}, "t2")),
    ).toBeUndefined();
  });

  test("does not print a name that is not a tool name", () => {
    expect(watch(use("Bash\nignore this"), result())).toBe(
      "a tool that this launch may not call ran: (unprintable)",
    );
  });
});
