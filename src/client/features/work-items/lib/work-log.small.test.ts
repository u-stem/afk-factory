import { describe, expect, test } from "bun:test";

import type {
  RunResult,
  WorkLogEntry,
} from "@/client/features/work-items/api/work-items-api";
import {
  emptyNoticeOf,
  FOLLOW_TOLERANCE_PX,
  logEntryKey,
  logRunOptions,
  parseLogRun,
  pendingToolIndexes,
  previewLine,
  rowLayoutsOf,
  sameLogEntry,
  selectLogRun,
  shouldFollow,
  shouldStickToBottom,
  showsHeadCutNote,
  showsResultSection,
  showsRunPicker,
  type ToolKind,
  toolKindOf,
  toolMarkOf,
  type ToolResultView,
  toolResultView,
} from "@/client/features/work-items/lib/work-log";

const AT = "2026-12-12T01:00:00.000Z";

function run(id: string, attempt: number, result: RunResult = "failed") {
  return { id, attempt, result };
}

type ToolResult = Extract<WorkLogEntry, { kind: "tool" }>["result"];

function tool(result: ToolResult, id = "1:0") {
  return {
    kind: "tool",
    id,
    at: AT,
    name: "Bash",
    summary: { text: "ls", mono: true },
    input: "command: ls",
    inputCut: false,
    result,
    nested: false,
  } as const satisfies WorkLogEntry;
}

const LAUNCH = {
  kind: "launch",
  id: "0:0",
  at: AT,
  phase: null,
} as const satisfies WorkLogEntry;
const END = {
  kind: "end",
  id: "9:0",
  at: AT,
  ok: true,
} as const satisfies WorkLogEntry;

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
  const done = tool({ head: "ok", tail: null, error: false, nonText: false });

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

  test("does not mark the call that submits the answer, which may get no result", () => {
    expect([
      ...pendingToolIndexes(
        [LAUNCH, { ...waiting, name: "StructuredOutput" }],
        true,
      ),
    ]).toEqual([]);
  });
});

function result(
  head: string,
  tail: string | null = null,
  error = false,
  nonText = false,
) {
  return { head, tail, error, nonText };
}

describe("toolResultView", () => {
  test("says pending for a waiting call", () => {
    expect(toolResultView(null, true)).toEqual({ kind: "pending" });
  });

  test("says missing for a call that ended without a result", () => {
    expect(toolResultView(null, false)).toEqual({ kind: "missing" });
  });

  test("says empty for an empty result", () => {
    expect(toolResultView(result(""), false)).toEqual({
      kind: "empty",
      error: false,
    });
  });

  test("keeps the error flag of an empty result", () => {
    expect(toolResultView(result("", null, true), false)).toEqual({
      kind: "empty",
      error: true,
    });
  });

  test("shows the text of a short result", () => {
    expect(toolResultView(result("done"), false)).toEqual({
      kind: "text",
      head: "done",
      tail: null,
      nonText: false,
      error: false,
    });
  });

  test("keeps the head and the tail of a long result", () => {
    expect(toolResultView(result("a", "z", true), false)).toEqual({
      kind: "text",
      head: "a",
      tail: "z",
      nonText: false,
      error: true,
    });
  });

  test("treats an empty tail with an empty head as empty", () => {
    expect(toolResultView(result("", ""), false)).toEqual({
      kind: "empty",
      error: false,
    });
  });

  test("keeps the omission of non-text content", () => {
    expect(toolResultView(result("a", null, false, true), false)).toEqual({
      kind: "text",
      head: "a",
      tail: null,
      nonText: true,
      error: false,
    });
  });

  test("shows a result of only non-text content as text, not as empty", () => {
    expect(toolResultView(result("", null, false, true), false)).toEqual({
      kind: "text",
      head: "",
      tail: null,
      nonText: true,
      error: false,
    });
  });
});

describe("toolMarkOf", () => {
  test("marks a pending call", () => {
    expect(toolMarkOf({ kind: "pending" })).toBe("pending");
  });

  test("marks an error text", () => {
    expect(
      toolMarkOf({
        kind: "text",
        head: "x",
        tail: null,
        nonText: false,
        error: true,
      }),
    ).toBe("error");
  });

  test("marks an empty error result", () => {
    expect(toolMarkOf({ kind: "empty", error: true })).toBe("error");
  });

  test("marks nothing for a result without an error", () => {
    expect(
      toolMarkOf({
        kind: "text",
        head: "x",
        tail: null,
        nonText: false,
        error: false,
      }),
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

describe("emptyNoticeOf", () => {
  test("says nothing when there are entries", () => {
    expect(emptyNoticeOf({ entryCount: 2, headCut: false })).toBeNull();
  });

  test("says nothing when there are entries, even if the head was cut", () => {
    expect(emptyNoticeOf({ entryCount: 2, headCut: true })).toBeNull();
  });

  test("says empty when there is no entry", () => {
    expect(emptyNoticeOf({ entryCount: 0, headCut: false })).toBe("empty");
  });

  test("says too long, not empty, when the head was cut and no entry could be read", () => {
    expect(emptyNoticeOf({ entryCount: 0, headCut: true })).toBe("too_long");
  });
});

describe("showsHeadCutNote", () => {
  test.each([
    [3, true, true],
    [3, false, false],
    [0, true, false],
    [0, false, false],
  ])("with %i entries and headCut %p says %p", (entryCount, headCut, shown) => {
    expect(showsHeadCutNote({ entryCount, headCut })).toBe(shown);
  });
});

describe("logEntryKey", () => {
  test("puts the run before the entry", () => {
    expect(logEntryKey("run-1", "40:2")).toBe("run-1:40:2");
  });

  test("differs between runs for the same entry id", () => {
    expect(logEntryKey("a", "0:0")).not.toBe(logEntryKey("b", "0:0"));
  });
});

describe("sameLogEntry", () => {
  test("is true for the same object", () => {
    expect(sameLogEntry(LAUNCH, LAUNCH)).toBe(true);
  });

  test("is true for a re-read entry with the same id and kind", () => {
    expect(sameLogEntry(LAUNCH, { ...LAUNCH })).toBe(true);
  });

  test("is false for another id", () => {
    expect(sameLogEntry(LAUNCH, { ...LAUNCH, id: "1:0" })).toBe(false);
  });

  test("is false for another kind with the same id", () => {
    expect(sameLogEntry(LAUNCH, { ...END, id: LAUNCH.id })).toBe(false);
  });

  test("is true for a tool whose result is still missing", () => {
    expect(sameLogEntry(tool(null), tool(null))).toBe(true);
  });

  test("is false when the result of a tool arrived", () => {
    expect(sameLogEntry(tool(null), tool(result("ok")))).toBe(false);
  });

  test("is true for a tool with the same result", () => {
    expect(sameLogEntry(tool(result("ok", "z")), tool(result("ok", "z")))).toBe(
      true,
    );
  });

  test.each<[string, ToolResult]>([
    ["head", result("no")],
    ["tail", result("ok", "t")],
    ["error", result("ok", null, true)],
    ["nonText", result("ok", null, false, true)],
  ])("is false when the %s of the result differs", (_field, other) => {
    expect(sameLogEntry(tool(result("ok")), tool(other))).toBe(false);
  });

  test("is false when a result went away", () => {
    expect(sameLogEntry(tool(result("ok")), tool(null))).toBe(false);
  });
});

describe("shouldFollow", () => {
  const AT_BOTTOM = () => ({
    scrollTop: 800,
    clientHeight: 200,
    scrollHeight: 1000,
  });
  const SCROLLED_UP = () => ({
    scrollTop: 100,
    clientHeight: 200,
    scrollHeight: 1000,
  });
  const before = { runId: "a", lastId: "30:0", running: true };
  const base = {
    previous: before,
    next: { ...before, lastId: "90:0" },
    metrics: AT_BOTTOM,
  };

  test("follows when the log grew while the viewport was at the bottom", () => {
    expect(shouldFollow(base)).toBe(true);
  });

  test("follows when the first entry arrives", () => {
    expect(
      shouldFollow({
        ...base,
        previous: { ...before, lastId: null },
      }),
    ).toBe(true);
  });

  test("does not follow when the log grew while scrolled up", () => {
    expect(shouldFollow({ ...base, metrics: SCROLLED_UP })).toBe(false);
  });

  test("does not follow when the run changed, even to a longer log at the bottom", () => {
    expect(shouldFollow({ ...base, next: { ...base.next, runId: "b" } })).toBe(
      false,
    );
  });

  test("follows the last batch of a run that finished in the same render", () => {
    expect(
      shouldFollow({ ...base, next: { ...base.next, running: false } }),
    ).toBe(true);
  });

  test("does not follow a run that was not running before and is not now", () => {
    expect(
      shouldFollow({
        ...base,
        previous: { ...before, running: false },
        next: { ...base.next, running: false },
      }),
    ).toBe(false);
  });

  test("follows a run that has just started running", () => {
    expect(
      shouldFollow({ ...base, previous: { ...before, running: false } }),
    ).toBe(true);
  });

  test("follows when the window slid and the count did not change", () => {
    // 前の件が落ちて、後ろに件が足された。件の数は同じで、いちばん後ろの鍵だけが替わる。
    expect(
      shouldFollow({
        ...base,
        previous: { ...before, lastId: "8388700:1" },
        next: { ...before, lastId: "8388900:0" },
      }),
    ).toBe(true);
  });

  test("does not follow when the last entry is the same", () => {
    expect(shouldFollow({ ...base, next: before })).toBe(false);
  });

  test("does not follow when the log is empty", () => {
    expect(shouldFollow({ ...base, next: { ...before, lastId: null } })).toBe(
      false,
    );
  });

  test("does not measure the viewport when it has no reason to follow", () => {
    const measured: string[] = [];

    shouldFollow({
      ...base,
      next: before,
      metrics: () => {
        measured.push("measured");
        return AT_BOTTOM();
      },
    });

    expect(measured).toEqual([]);
  });
});

describe("toolKindOf", () => {
  test.each<[string, ToolKind]>([
    ["Bash", "terminal"],
    ["Read", "read"],
    ["NotebookEdit", "edit"],
    ["Edit", "edit"],
    ["Write", "write"],
    ["Grep", "search"],
    ["Glob", "glob"],
    ["Task", "agent"],
    ["Agent", "agent"],
    ["WebFetch", "web"],
    ["WebSearch", "web"],
    ["StructuredOutput", "submit"],
    ["Skill", "other"],
    ["mcp__docs__search", "other"],
    ["constructor", "other"],
  ])("sorts %s as %s", (name, kind) => {
    expect(toolKindOf(name)).toBe(kind);
  });

  test("sorts a name that could not be read as other", () => {
    expect(toolKindOf(null)).toBe("other");
  });
});

describe("rowLayoutsOf", () => {
  const text = (id: string, nested = false) =>
    ({
      kind: "text",
      id,
      at: AT,
      text: "a",
      cut: false,
      nested,
    }) as const satisfies WorkLogEntry;
  const thinking = (id: string) =>
    ({
      kind: "thinking",
      id,
      at: AT,
      text: "a",
      cut: false,
      nested: false,
    }) as const satisfies WorkLogEntry;
  const launch = (id: string, at: string | null = AT) =>
    ({ kind: "launch", id, at, phase: null }) as const satisfies WorkLogEntry;
  const failedEnd = {
    kind: "end",
    id: "8:0",
    at: AT,
    ok: false,
  } as const satisfies WorkLogEntry;

  function layouts(entries: readonly WorkLogEntry[]) {
    return rowLayoutsOf(entries);
  }

  test("is empty for no entries", () => {
    expect(layouts([])).toEqual([]);
  });

  test("hides an end that is not an error", () => {
    expect(layouts([text("1:0"), END])[1]?.visible).toBe(false);
  });

  test("shows an end that is an error", () => {
    expect(layouts([text("1:0"), failedEnd])[1]?.visible).toBe(true);
  });

  test("shows every other entry", () => {
    expect(
      layouts([LAUNCH, tool(null), text("1:0"), thinking("2:0")]).map(
        (layout) => layout.visible,
      ),
    ).toEqual([true, true, true, true]);
  });

  test("gives the entry after a launch a small gap", () => {
    expect(layouts([LAUNCH, tool(null)]).map((layout) => layout.gap)).toEqual([
      "none",
      "small",
    ]);
  });

  test("hides a launch with no time when no rule is drawn", () => {
    expect(layouts([launch("1:0", null)])[0]?.visible).toBe(false);
  });

  test("shows a launch with no time when a rule is drawn", () => {
    expect(layouts([LAUNCH, launch("5:0", null)])[1]).toEqual({
      visible: true,
      gap: "large",
      rule: true,
      joined: false,
    });
  });

  test("joins a row of a sub-agent to the previous row of the same sub-agent", () => {
    expect(layouts([text("1:0", true), text("2:0", true)])[1]?.joined).toBe(
      true,
    );
  });

  test("does not join a row of a sub-agent to a row outside it", () => {
    expect(layouts([text("1:0"), text("2:0", true)])[1]?.joined).toBe(false);
  });

  test("packs consecutive activity rows with no gap", () => {
    expect(
      layouts([tool(null, "1:0"), thinking("2:0"), tool(null, "3:0")]).map(
        (layout) => layout.gap,
      ),
    ).toEqual(["none", "none", "none"]);
  });

  test("spaces a statement after a statement", () => {
    expect(layouts([text("1:0"), text("2:0")])[1]?.gap).toBe("normal");
  });

  test("spaces a statement after a group of activity rows", () => {
    expect(layouts([tool(null, "1:0"), text("2:0")])[1]?.gap).toBe("normal");
  });

  test("gives the first visible entry no gap", () => {
    expect(layouts([END, text("1:0")])[1]?.gap).toBe("none");
  });

  test("measures the gap from the previous visible entry, not from a hidden end", () => {
    expect(layouts([tool(null, "1:0"), END, tool(null, "3:0")])[2]?.gap).toBe(
      "none",
    );
  });

  test("draws a rule only on a launch that has an earlier launch", () => {
    expect(
      layouts([launch("1:0"), text("2:0"), launch("3:0")]).map(
        (layout) => layout.rule,
      ),
    ).toEqual([false, false, true]);
  });

  test("gives a later launch a large gap", () => {
    expect(layouts([text("1:0"), launch("2:0")])[1]?.gap).toBe("large");
  });

  test("gives a launch at the very start no gap", () => {
    expect(layouts([launch("1:0")])[0]?.gap).toBe("none");
  });

  test("gives an error end the normal gap", () => {
    expect(layouts([tool(null), failedEnd])[1]?.gap).toBe("normal");
  });

  test("gives the entry after an error end the normal gap", () => {
    expect(layouts([failedEnd, tool(null)])[1]?.gap).toBe("normal");
  });
});

describe("showsResultSection", () => {
  const present: ToolResultView = {
    kind: "text",
    head: "ok",
    tail: null,
    nonText: false,
    error: false,
  };

  test.each<[string, ToolKind, ToolResultView, boolean]>([
    ["a result", "terminal", present, true],
    ["no result of an ordinary tool", "terminal", { kind: "missing" }, true],
    ["an empty result", "terminal", { kind: "empty", error: false }, true],
    ["a waiting tool", "terminal", { kind: "pending" }, false],
    ["a waiting submission", "submit", { kind: "pending" }, false],
    ["no result of a submission", "submit", { kind: "missing" }, false],
    ["a result of a submission", "submit", present, true],
  ])("%s", (_case, kind, view, shown) => {
    expect(showsResultSection(kind, view)).toBe(shown);
  });
});

describe("rowLayoutsOf when entries are appended", () => {
  const text = (id: string, nested = false) =>
    ({
      kind: "text",
      id,
      at: AT,
      text: "a",
      cut: false,
      nested,
    }) as const satisfies WorkLogEntry;
  const nestedTool = { ...tool(null, "4:0"), nested: true };
  const base: readonly WorkLogEntry[] = [
    { kind: "launch", id: "0:0", at: AT, phase: null },
    text("1:0"),
    tool(null, "2:0"),
    { ...text("3:0"), nested: true },
    nestedTool,
  ];

  test.each<[string, WorkLogEntry]>([
    ["a launch", { kind: "launch", id: "9:0", at: AT, phase: null }],
    [
      "a launch with no time",
      { kind: "launch", id: "9:0", at: null, phase: null },
    ],
    ["an end", { kind: "end", id: "9:0", at: AT, ok: true }],
    ["an error end", { kind: "end", id: "9:0", at: AT, ok: false }],
    ["a statement", text("9:0")],
    ["a nested statement", text("9:0", true)],
    ["a nested tool call", { ...tool(null, "9:0"), nested: true }],
    ["a tool call", tool(null, "9:0")],
  ])(
    "leaves the layout of the earlier rows unchanged after %s",
    (_case, added) => {
      const before = rowLayoutsOf(base);
      const after = rowLayoutsOf([...base, added]);
      expect(after.slice(0, base.length)).toEqual(Array.from(before));
    },
  );

  test("leaves the layout of the earlier rows unchanged for every prefix of a log", () => {
    const full: readonly WorkLogEntry[] = [
      ...base,
      { kind: "end", id: "5:0", at: AT, ok: false },
      { kind: "launch", id: "6:0", at: null, phase: null },
      text("7:0", true),
      { kind: "launch", id: "8:0", at: AT, phase: null },
    ];
    const layouts = rowLayoutsOf(full);
    const stable = full.every((_entry, length) =>
      rowLayoutsOf(full.slice(0, length)).every(
        (layout, index) =>
          JSON.stringify(layout) === JSON.stringify(layouts[index]),
      ),
    );
    expect(stable).toBe(true);
  });
});
