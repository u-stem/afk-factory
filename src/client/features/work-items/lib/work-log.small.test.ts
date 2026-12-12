import { describe, expect, test } from "bun:test";

import type {
  RunResult,
  WorkLogEntry,
} from "@/client/features/work-items/api/work-items-api";
import {
  FOLLOW_TOLERANCE_PX,
  logRunOptions,
  parseLogRun,
  pendingToolIndexes,
  previewLine,
  selectLogRun,
  shouldStickToBottom,
  showsRunPicker,
  toolMarkOf,
  toolResultView,
} from "@/client/features/work-items/lib/work-log";

const AT = "2026-12-12T01:00:00.000Z";

function run(id: string, attempt: number, result: RunResult = "failed") {
  return { id, attempt, result };
}

function tool(result: Extract<WorkLogEntry, { kind: "tool" }>["result"]) {
  return {
    kind: "tool",
    at: AT,
    name: "Bash",
    input: "command: ls",
    inputCut: false,
    result,
    nested: false,
  } as const satisfies WorkLogEntry;
}

const LAUNCH = { kind: "launch", at: AT } as const satisfies WorkLogEntry;
const END = { kind: "end", at: AT, ok: true } as const satisfies WorkLogEntry;

describe("parseLogRun", () => {
  test("keeps a run id", () => {
    expect(parseLogRun("run-1")).toBe("run-1");
  });

  test("reads an empty string as no choice", () => {
    expect(parseLogRun("")).toBeUndefined();
  });

  test.each([[undefined], [["a", "b"]], [3], [null]])(
    "reads %p as no choice",
    (value) => {
      expect(parseLogRun(value)).toBeUndefined();
    },
  );
});

describe("selectLogRun", () => {
  const newest = run("b", 2);
  const oldest = run("a", 1);
  const runs = [newest, oldest];

  test("picks the newest run when none is asked for", () => {
    expect(selectLogRun(runs, undefined)).toEqual({
      kind: "found",
      run: newest,
    });
  });

  test("picks the asked-for run", () => {
    expect(selectLogRun(runs, "a")).toEqual({ kind: "found", run: oldest });
  });

  test("says unknown for a run the item does not have", () => {
    expect(selectLogRun(runs, "zzz")).toEqual({ kind: "unknown" });
  });

  test("says none when the item has no run and none is asked for", () => {
    expect(selectLogRun([], undefined)).toEqual({ kind: "none" });
  });

  test("says unknown when the item has no run and one is asked for", () => {
    expect(selectLogRun([], "a")).toEqual({ kind: "unknown" });
  });
});

describe("logRunOptions", () => {
  test("reads like the attempt headers, newest first", () => {
    expect(logRunOptions([run("b", 3, "failed"), run("a", 2)])).toEqual([
      { id: "b", label: "3 回目 · 失敗" },
      { id: "a", label: "2 回目 · 失敗" },
    ]);
  });
});

describe("showsRunPicker", () => {
  test.each([
    [0, false],
    [1, false],
    [2, true],
    [5, true],
  ])("with %i runs says %p", (count, expected) => {
    expect(showsRunPicker(Array.from({ length: count }))).toBe(expected);
  });
});

describe("previewLine", () => {
  test("keeps a single line", () => {
    expect(previewLine("command: ls -la")).toBe("command: ls -la");
  });

  test("takes the first line of several", () => {
    expect(previewLine("first\nsecond")).toBe("first");
  });

  test("skips blank lines and trims spaces", () => {
    expect(previewLine("\n  \n   hello  \nnext")).toBe("hello");
  });

  test("returns an empty string for an empty text", () => {
    expect(previewLine("  \n ")).toBe("");
  });
});

describe("pendingToolIndexes", () => {
  const waiting = tool(null);
  const done = tool({ head: "ok", tail: null, error: false });

  test("marks a call without a result while the run is running", () => {
    expect([...pendingToolIndexes([LAUNCH, done, waiting], true)]).toEqual([2]);
  });

  test("marks nothing when the run is not running", () => {
    expect(pendingToolIndexes([LAUNCH, waiting], false).size).toBe(0);
  });

  test("marks nothing once the launch has ended", () => {
    expect(pendingToolIndexes([LAUNCH, waiting, END], true).size).toBe(0);
  });

  test("marks a call of the last launch after an earlier launch ended", () => {
    expect([
      ...pendingToolIndexes([LAUNCH, waiting, END, LAUNCH, waiting], true),
    ]).toEqual([4]);
  });

  test("does not mark a call of an earlier launch", () => {
    expect([
      ...pendingToolIndexes([LAUNCH, waiting, LAUNCH, done], true),
    ]).toEqual([]);
  });

  test("marks a call in a log that has no launch row", () => {
    expect([...pendingToolIndexes([waiting], true)]).toEqual([0]);
  });
});

describe("toolResultView", () => {
  test("says pending for a waiting call", () => {
    expect(toolResultView(null, true)).toEqual({ kind: "pending" });
  });

  test("says missing for a call that ended without a result", () => {
    expect(toolResultView(null, false)).toEqual({ kind: "missing" });
  });

  test("says empty for an empty result", () => {
    expect(
      toolResultView({ head: "", tail: null, error: false }, false),
    ).toEqual({ kind: "empty", error: false });
  });

  test("keeps the error flag of an empty result", () => {
    expect(
      toolResultView({ head: "", tail: null, error: true }, false),
    ).toEqual({ kind: "empty", error: true });
  });

  test("shows the text of a short result", () => {
    expect(
      toolResultView({ head: "done", tail: null, error: false }, false),
    ).toEqual({ kind: "text", head: "done", tail: null, error: false });
  });

  test("keeps the head and the tail of a long result", () => {
    expect(
      toolResultView({ head: "a", tail: "z", error: true }, false),
    ).toEqual({ kind: "text", head: "a", tail: "z", error: true });
  });

  test("treats an empty tail with an empty head as empty", () => {
    expect(toolResultView({ head: "", tail: "", error: false }, false)).toEqual(
      { kind: "empty", error: false },
    );
  });
});

describe("toolMarkOf", () => {
  test("marks a pending call", () => {
    expect(toolMarkOf({ kind: "pending" })).toBe("pending");
  });

  test("marks an error text", () => {
    expect(
      toolMarkOf({ kind: "text", head: "x", tail: null, error: true }),
    ).toBe("error");
  });

  test("marks an empty error result", () => {
    expect(toolMarkOf({ kind: "empty", error: true })).toBe("error");
  });

  test("marks nothing for a result without an error", () => {
    expect(
      toolMarkOf({ kind: "text", head: "x", tail: null, error: false }),
    ).toBeNull();
  });

  test("marks nothing for a missing result", () => {
    expect(toolMarkOf({ kind: "missing" })).toBeNull();
  });
});

describe("shouldStickToBottom", () => {
  test("sticks when the viewport is at the bottom", () => {
    expect(
      shouldStickToBottom({
        scrollTop: 800,
        clientHeight: 200,
        scrollHeight: 1000,
      }),
    ).toBe(true);
  });

  test("sticks within the tolerance", () => {
    expect(
      shouldStickToBottom({
        scrollTop: 800 - FOLLOW_TOLERANCE_PX,
        clientHeight: 200,
        scrollHeight: 1000,
      }),
    ).toBe(true);
  });

  test("does not stick beyond the tolerance", () => {
    expect(
      shouldStickToBottom({
        scrollTop: 800 - FOLLOW_TOLERANCE_PX - 1,
        clientHeight: 200,
        scrollHeight: 1000,
      }),
    ).toBe(false);
  });

  test("sticks when the page fits the viewport", () => {
    expect(
      shouldStickToBottom({
        scrollTop: 0,
        clientHeight: 900,
        scrollHeight: 900,
      }),
    ).toBe(true);
  });
});
