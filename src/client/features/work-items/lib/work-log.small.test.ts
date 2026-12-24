import { describe, expect, test } from "bun:test";

import type {
  Run,
  RunPhase,
  RunResult,
  WorkItemKind,
  WorkLogEntry,
} from "@/client/features/work-items/api/work-items-api";
import {
  emptyNoticeOf,
  FOLLOW_TOLERANCE_PX,
  launchLabelOf,
  linkedStatementId,
  logBlocksOf,
  logEntryKey,
  logRunOptions,
  logSectionKey,
  parseLogAt,
  parseLogRun,
  pendingToolIndexes,
  previewLine,
  revealTargetOf,
  rowLayoutsOf,
  sameLogEntry,
  type SectionEntry,
  sectionMarksOf,
  type SectionMember,
  sectionOpenOf,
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
  withRecordedStates,
} from "@/client/features/work-items/lib/work-log";

const AT = "2026-12-12T01:00:00.000Z";

function run(
  id: string,
  attempt: number,
  result: RunResult = "failed",
  inputRequest: Run["inputRequest"] = null,
) {
  return {
    id,
    attempt,
    result,
    inputRequest,
    requirementsRedone: false,
    designRedone: false,
  };
}

type ToolResult = Extract<WorkLogEntry, { kind: "tool" }>["result"];

function tool(result: ToolResult, id = "1:0") {
  return {
    kind: "tool",
    id,
    at: AT,
    name: "Bash",
    summary: { text: "ls", mono: true },
    description: null,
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
  label: null,
  claudeCodeVersion: null,
  calls: null,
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

describe("parseLogAt", () => {
  test("keeps the value that asks for the last statement", () => {
    expect(parseLogAt("last")).toBe("last");
  });

  test.each([[undefined], [""], ["first"], ["LAST"], [["last"]], [3], [null]])(
    "reads %p as no choice",
    (value) => {
      expect(parseLogAt(value)).toBeUndefined();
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
      { id: "b", label: "3回目 · 失敗" },
      { id: "a", label: "2回目 · 失敗" },
    ]);
  });

  test("calls a run that stopped for input a stop, not a failure", () => {
    const stopped = run("a", 1, "failed", {
      id: "s",
      state: "unanswered",
      hasAgentMessage: true,
    });

    expect(logRunOptions([stopped])).toEqual([
      { id: "a", label: "1回目 · 止まり" },
    ]);
  });

  test("calls a run whose stop was closed a stop too", () => {
    const closed = run("a", 1, "failed", {
      id: "s",
      state: "closed",
      hasAgentMessage: true,
    });

    expect(logRunOptions([closed])).toEqual([
      { id: "a", label: "1回目 · 止まり" },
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
  const done = tool({
    head: "ok",
    tail: null,
    error: false,
    recovered: false,
    nonText: false,
  });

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
  recovered = false,
) {
  return { head, tail, error, recovered, nonText };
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

  test("is true when only the recovery from the error differs, because no row shows it", () => {
    expect(
      sameLogEntry(
        tool(result("no", null, true)),
        tool(result("no", null, true, false, true)),
      ),
    ).toBe(true);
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
  const before = {
    runId: "a",
    lastId: "30:0",
    running: true,
    tailCollapsed: false,
  };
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

  test("does not follow when the last section is collapsed, because nothing visible was added", () => {
    expect(
      shouldFollow({ ...base, next: { ...base.next, tailCollapsed: true } }),
    ).toBe(false);
  });

  test("follows into a new open section even when the one before it is collapsed", () => {
    // 閉じた区切りの後ろに、新しい区切りが足された。いちばん後ろの区切りは、新しい、開いたもの。
    expect(
      shouldFollow({
        ...base,
        previous: { ...before, tailCollapsed: true },
        next: { ...base.next, tailCollapsed: false },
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

const textEntry = (id: string, nested = false) =>
  ({
    kind: "text",
    id,
    at: AT,
    text: "a",
    cut: false,
    nested,
  }) as const satisfies WorkLogEntry;
const thinkingEntry = (id: string) =>
  ({
    kind: "thinking",
    id,
    at: AT,
    text: "a",
    cut: false,
    nested: false,
  }) as const satisfies WorkLogEntry;
type LaunchEntryLabel = Extract<WorkLogEntry, { kind: "launch" }>["label"];
const launchEntry = (id: string, label: LaunchEntryLabel = null) =>
  ({
    kind: "launch",
    id,
    at: AT,
    label,
    claudeCodeVersion: null,
    calls: null,
  }) as const satisfies WorkLogEntry;
const endEntry = (id: string, ok: boolean) =>
  ({ kind: "end", id, at: AT, ok }) as const satisfies WorkLogEntry;

function membersOf(entries: readonly SectionEntry[]): SectionMember[] {
  return entries.map((entry, index) => ({ entry, index }));
}

describe("logBlocksOf", () => {
  test("is empty for no entries", () => {
    expect(logBlocksOf([])).toEqual({ head: [], sections: [] });
  });

  test("splits the entries at each launch", () => {
    const blocks = logBlocksOf([
      launchEntry("0:0", "implementing"),
      textEntry("1:0"),
      launchEntry("2:0", "fixing"),
      textEntry("3:0"),
      endEntry("4:0", true),
    ]);
    expect(
      blocks.sections.map((section) => [
        section.launch.id,
        section.index,
        section.members.map((member) => member.entry.id),
      ]),
    ).toEqual([
      ["0:0", 0, ["1:0"]],
      ["2:0", 2, ["3:0", "4:0"]],
    ]);
  });

  test("keeps the position of each member in the whole log", () => {
    const blocks = logBlocksOf([
      launchEntry("0:0"),
      textEntry("1:0"),
      textEntry("2:0"),
    ]);
    expect(blocks.sections[0]?.members.map((member) => member.index)).toEqual([
      1, 2,
    ]);
  });

  test("keeps the entries before the first launch apart, outside any section", () => {
    const blocks = logBlocksOf([textEntry("0:0"), launchEntry("1:0")]);
    expect([
      blocks.head.map((member) => member.entry.id),
      blocks.sections.length,
    ]).toEqual([["0:0"], 1]);
  });

  test("makes a launch with nothing after it a section with no members", () => {
    expect(logBlocksOf([launchEntry("0:0")]).sections[0]?.members).toEqual([]);
  });

  test("keeps the sections before it unchanged when entries are added", () => {
    const base = [launchEntry("0:0"), textEntry("1:0")];
    const before = logBlocksOf(base).sections.map((s) => s.launch.id);
    const after = logBlocksOf([
      ...base,
      textEntry("2:0"),
      launchEntry("3:0"),
    ]).sections.map((s) => s.launch.id);
    expect(after.slice(0, before.length)).toEqual(before);
  });
});

describe("launchLabelOf", () => {
  test.each<[RunPhase, string]>([
    ["preparing", "準備"],
    ["implementing", "実装"],
    ["verifying", "検証"],
    ["fixing", "直し"],
    ["publishing", "PR"],
    ["reporting", "報告"],
  ])("names %s for a feature", (phase, label) => {
    expect(launchLabelOf(phase, "feature")).toBe(label);
  });

  test("names the implementing phase of an investigation 調査", () => {
    expect(launchLabelOf("implementing", "investigation")).toBe("調査");
  });

  test("names the implementing phase of a review レビュー", () => {
    expect(launchLabelOf("implementing", "review")).toBe("レビュー");
  });

  test("does not add a count to the fixing phase", () => {
    expect(launchLabelOf("fixing", "bug")).toBe("直し");
  });

  test("names a launch without a label 起動", () => {
    expect(launchLabelOf(null, "feature")).toBe("起動");
  });

  test.each<WorkItemKind>(["feature", "investigation", "review"])(
    "names the launch of the review before the pull request PR 前のレビュー for a %s",
    (kind) => {
      expect(launchLabelOf("pre_reviewing", kind)).toBe("PR 前のレビュー");
    },
  );

  test.each<WorkItemKind>(["feature", "bug"])(
    "names the launch that refutes the design 設計の反証 for a %s",
    (kind) => {
      expect(launchLabelOf("refuting_design", kind)).toBe("設計の反証");
    },
  );

  test.each<WorkItemKind>(["feature", "investigation", "review"])(
    "names the launch that checks the claims of the body 本文の確かめ for a %s",
    (kind) => {
      expect(launchLabelOf("claim_checking", kind)).toBe("本文の確かめ");
    },
  );

  test.each<WorkItemKind>(["feature", "investigation", "review"])(
    "names the launch that fixes the findings of the review before the pull request 指摘の直し for a %s",
    (kind) => {
      expect(launchLabelOf("fixing_findings", kind)).toBe("指摘の直し");
    },
  );

  test.each<WorkItemKind>(["feature", "investigation", "review"])(
    "names the launch that writes the replies 回答 for a %s",
    (kind) => {
      expect(launchLabelOf("replying", kind)).toBe("回答");
    },
  );

  test("titles the sections of a revision run with replies 実装 then 回答", () => {
    const blocks = logBlocksOf([
      launchEntry("0:0", "implementing"),
      textEntry("1:0"),
      launchEntry("2:0", "replying"),
      textEntry("3:0"),
    ]);
    expect(
      blocks.sections.map((section) =>
        launchLabelOf(section.launch.label, "feature"),
      ),
    ).toEqual(["実装", "回答"]);
  });
});

describe("sectionMarksOf", () => {
  const failedTool = tool(result("x", null, true), "2:0");
  const recoveredTool = tool(result("x", null, true, false, true), "2:5");
  const okTool = tool(result("x"), "3:0");

  function marks(
    entries: readonly SectionEntry[],
    running = false,
    last = false,
    failedCalls = false,
  ) {
    return sectionMarksOf({
      members: membersOf(entries),
      running,
      last,
      failedCalls,
    });
  }

  test("has no mark for a section with nothing to report", () => {
    expect(marks([textEntry("1:0"), okTool])).toEqual([]);
  });

  test("marks a section that ended in error, and nothing else", () => {
    expect(marks([failedTool, endEntry("4:0", false)], true, true)).toEqual([
      "ended_error",
    ]);
  });

  test("marks a section that holds tool calls it did not recover from, without a count", () => {
    expect(marks([failedTool, failedTool, okTool])).toEqual(["has_error"]);
  });

  test("does not mark a section whose only failed tool calls were recovered from", () => {
    expect(marks([recoveredTool, okTool, endEntry("4:0", true)])).toEqual([]);
  });

  test("marks a section that recovered from one failed tool call but not from another", () => {
    expect(marks([recoveredTool, okTool, failedTool])).toEqual(["has_error"]);
  });

  test("marks a section whose launch stopped without an end after a failed tool call", () => {
    expect(marks([failedTool], false, true)).toEqual(["has_error"]);
  });

  test("does not mark a section that ended well", () => {
    expect(marks([okTool, endEntry("4:0", true)], true, true)).toEqual([]);
  });

  test("marks the last section of a running run that has not ended", () => {
    expect(marks([okTool], true, true)).toEqual(["running"]);
  });

  test("does not mark a section that is not the last as running", () => {
    expect(marks([okTool], true, false)).toEqual([]);
  });

  test("does not mark the last section of a run that is not running", () => {
    expect(marks([okTool], false, true)).toEqual([]);
  });

  test("marks a running section that holds a failed tool call as running alone, because it may still recover", () => {
    expect(marks([failedTool], true, true)).toEqual(["running"]);
  });

  test("marks the failed tool call once the running launch has ended", () => {
    expect(marks([failedTool, endEntry("4:0", true)], true, true)).toEqual([
      "has_error",
    ]);
  });

  test("marks a section whose launch has failed model calls with the same mark", () => {
    expect(marks([okTool], false, false, true)).toEqual(["has_error"]);
  });

  test("marks failed model calls and a failed tool call once", () => {
    expect(marks([failedTool], false, false, true)).toEqual(["has_error"]);
  });

  test("marks a running section that has failed model calls with both marks", () => {
    expect(marks([okTool], true, true, true)).toEqual(["running", "has_error"]);
  });

  test("marks a section that ended in error alone even with failed model calls", () => {
    expect(marks([endEntry("4:0", false)], true, true, true)).toEqual([
      "ended_error",
    ]);
  });

  test("marks an empty last section of a running run as running", () => {
    expect(marks([], true, true)).toEqual(["running"]);
  });
});

describe("logSectionKey", () => {
  test("differs from the key of an entry", () => {
    expect(logSectionKey("run-1", "1:0")).not.toBe(logEntryKey("run-1", "1:0"));
  });

  test("starts with the run id, so that it does not carry over to another run", () => {
    expect(logSectionKey("run-1", "1:0").startsWith("run-1:")).toBe(true);
  });
});

describe("sectionOpenOf", () => {
  const first = [launchEntry("0:0", "implementing"), textEntry("1:0")];
  const second = [launchEntry("2:0", "fixing"), textEntry("3:0")];
  const running = [...first, endEntry("1:9", true), ...second];

  function openOf(
    entries: readonly WorkLogEntry[],
    options: {
      running?: boolean;
      states?: ReadonlyMap<string, boolean>;
      runId?: string;
      reveal?: string | null;
    } = {},
  ) {
    return sectionOpenOf({
      runId: options.runId ?? "run-1",
      sections: logBlocksOf(entries).sections,
      running: options.running ?? false,
      states: options.states ?? new Map(),
      reveal: options.reveal ?? null,
    });
  }

  test("opens the section to reveal even though there are several and none is running", () => {
    expect([...openOf([...first, ...second], { reveal: "0:0" }).open]).toEqual([
      "0:0",
    ]);
  });

  test("opens the section to reveal over a closed state that was recorded", () => {
    const states = new Map([[logSectionKey("run-1", "0:0"), false]]);
    expect([
      ...openOf([...first, ...second], { reveal: "0:0", states }).open,
    ]).toEqual(["0:0"]);
  });

  test("keeps the other sections as they would start", () => {
    expect(
      openOf([...first, ...second], { reveal: "0:0" }).open.has("2:0"),
    ).toBe(false);
  });

  test("asks to record the section to reveal as open", () => {
    expect(
      openOf([...first, ...second], { reveal: "0:0" }).record.get(
        logSectionKey("run-1", "0:0"),
      ),
    ).toBe(true);
  });

  test("starts every section closed when there are several and none is running", () => {
    expect([...openOf([...first, ...second]).open]).toEqual([]);
  });

  test("starts the running section open", () => {
    expect([...openOf(running, { running: true }).open]).toEqual(["2:0"]);
  });

  test("keeps the sections before the running one closed", () => {
    expect(openOf(running, { running: true }).open.has("0:0")).toBe(false);
  });

  test("starts the last section closed when it has already ended, even in a running run", () => {
    expect([
      ...openOf([...running, endEntry("3:9", true)], { running: true }).open,
    ]).toEqual([]);
  });

  test("starts the only section open", () => {
    expect([...openOf(first).open]).toEqual(["0:0"]);
  });

  test("starts a lone section open even when it has ended with an error", () => {
    expect([...openOf([...first, endEntry("1:9", false)]).open]).toEqual([
      "0:0",
    ]);
  });

  test("has nothing open when there is no section", () => {
    expect([...openOf([textEntry("0:0")]).open]).toEqual([]);
  });

  test("asks to record the section that started open as open", () => {
    expect(
      openOf(running, { running: true }).record.get(
        logSectionKey("run-1", "2:0"),
      ),
    ).toBe(true);
  });

  test("asks to record a section that started closed as closed", () => {
    expect(
      openOf(running, { running: true }).record.get(
        logSectionKey("run-1", "0:0"),
      ),
    ).toBe(false);
  });

  test("asks to record every section shown for the first time", () => {
    expect(openOf([...first, ...second]).record.size).toBe(2);
  });

  test("keeps a closed section closed when the head drops and it becomes the only one", () => {
    // 最初に2つとも閉じて見せた。読む範囲が進み、先頭の区切りが落ちて、残った区切りだけになる。
    const shown = openOf([...first, endEntry("1:9", true), ...second]);
    const states = new Map(shown.record);
    expect([...openOf(second, { states }).open]).toEqual([]);
  });

  test("keeps the previous section open when a new launch arrives in a live run", () => {
    const states = new Map(openOf(first, { running: true }).record);
    const next = openOf([...first, ...second], { running: true, states });
    expect([...next.open].sort()).toEqual(["0:0", "2:0"]);
  });

  test("restores the states of a run that is shown again", () => {
    // 別の実行を見せて戻る。区切りの鍵は、実行の ID が前に付くので、別の実行の状態に混ざらない。
    const shown = openOf(running, { running: true });
    const other = openOf(first, { runId: "run-2" });
    const states = new Map([...shown.record, ...other.record]);
    expect([...openOf(running, { running: false, states }).open]).toEqual([
      "2:0",
    ]);
  });

  test("keeps a section open after its run has ended", () => {
    const states = new Map([[logSectionKey("run-1", "2:0"), true]]);
    expect([...openOf(running, { running: false, states }).open]).toEqual([
      "2:0",
    ]);
  });

  test("keeps a section open after its launch has ended", () => {
    const states = new Map([[logSectionKey("run-1", "2:0"), true]]);
    expect([
      ...openOf([...running, endEntry("3:9", true)], {
        running: true,
        states,
      }).open,
    ]).toEqual(["2:0"]);
  });

  test("keeps the only section open when a second one arrives", () => {
    const states = new Map([[logSectionKey("run-1", "0:0"), true]]);
    expect([...openOf([...first, ...second], { states }).open]).toEqual([
      "0:0",
    ]);
  });

  test("starts the second section closed when the first was the only one", () => {
    const states = new Map([[logSectionKey("run-1", "0:0"), true]]);
    expect(openOf([...first, ...second], { states }).open.has("2:0")).toBe(
      false,
    );
  });

  test("lets a person close a section that started open", () => {
    const states = new Map([[logSectionKey("run-1", "0:0"), false]]);
    expect([...openOf(first, { states }).open]).toEqual([]);
  });

  test("lets a person open a section that started closed", () => {
    const states = new Map([[logSectionKey("run-1", "0:0"), true]]);
    expect([...openOf([...first, ...second], { states }).open]).toEqual([
      "0:0",
    ]);
  });

  test("does not ask to record a section that a person already settled", () => {
    const states = new Map([[logSectionKey("run-1", "0:0"), false]]);
    expect(openOf(first, { states }).record.size).toBe(0);
  });

  test("does not ask to record a section that is already recorded", () => {
    const shown = openOf(running, { running: true });
    const states = new Map(shown.record);
    expect(openOf(running, { running: true, states }).record.size).toBe(0);
  });

  test("starts afresh in another run, whose sections share the same ids", () => {
    const states = new Map([[logSectionKey("run-1", "0:0"), true]]);
    expect([
      ...openOf([...first, ...second], { states, runId: "run-2" }).open,
    ]).toEqual([]);
  });
});

describe("withRecordedStates", () => {
  const current = new Map([["a", true]]);

  test("adds the keys that are not in the table yet", () => {
    expect([...withRecordedStates(current, new Map([["b", false]]))]).toEqual([
      ["a", true],
      ["b", false],
    ]);
  });

  test("does not overwrite a key that is already in the table", () => {
    expect(withRecordedStates(current, new Map([["a", false]])).get("a")).toBe(
      true,
    );
  });

  test("returns the same table when nothing is added, so that the screen does not render again", () => {
    expect(withRecordedStates(current, new Map([["a", false]]))).toBe(current);
  });

  test("returns the same table for an empty record", () => {
    expect(withRecordedStates(current, new Map())).toBe(current);
  });
});

describe("rowLayoutsOf", () => {
  function layouts(entries: readonly SectionEntry[]) {
    return rowLayoutsOf(membersOf(entries));
  }

  test("is empty for no entries", () => {
    expect(layouts([])).toEqual([]);
  });

  test("hides an end that is not an error", () => {
    expect(layouts([textEntry("1:0"), endEntry("2:0", true)])[1]?.visible).toBe(
      false,
    );
  });

  test("shows an end that is an error", () => {
    expect(
      layouts([textEntry("1:0"), endEntry("2:0", false)])[1]?.visible,
    ).toBe(true);
  });

  test("shows every other entry", () => {
    expect(
      layouts([tool(null), textEntry("1:0"), thinkingEntry("2:0")]).map(
        (layout) => layout.visible,
      ),
    ).toEqual([true, true, true]);
  });

  test("joins a row of a sub-agent to the previous row of the same sub-agent", () => {
    expect(
      layouts([textEntry("1:0", true), textEntry("2:0", true)])[1]?.joined,
    ).toBe(true);
  });

  test("does not join a row of a sub-agent to a row outside it", () => {
    expect(layouts([textEntry("1:0"), textEntry("2:0", true)])[1]?.joined).toBe(
      false,
    );
  });

  test("packs consecutive activity rows with no gap", () => {
    expect(
      layouts([tool(null, "1:0"), thinkingEntry("2:0"), tool(null, "3:0")]).map(
        (layout) => layout.gap,
      ),
    ).toEqual(["none", "none", "none"]);
  });

  test("spaces a statement after a statement", () => {
    expect(layouts([textEntry("1:0"), textEntry("2:0")])[1]?.gap).toBe(
      "normal",
    );
  });

  test("spaces a statement after a group of activity rows", () => {
    expect(layouts([tool(null, "1:0"), textEntry("2:0")])[1]?.gap).toBe(
      "normal",
    );
  });

  test("gives the first visible entry no gap", () => {
    expect(layouts([endEntry("1:0", true), textEntry("2:0")])[1]?.gap).toBe(
      "none",
    );
  });

  test("measures the gap from the previous visible entry, not from a hidden end", () => {
    expect(
      layouts([tool(null, "1:0"), endEntry("2:0", true), tool(null, "3:0")])[2]
        ?.gap,
    ).toBe("none");
  });

  test("gives an error end the normal gap", () => {
    expect(layouts([tool(null), endEntry("2:0", false)])[1]?.gap).toBe(
      "normal",
    );
  });

  test("gives the entry after an error end the normal gap", () => {
    expect(layouts([endEntry("1:0", false), tool(null)])[1]?.gap).toBe(
      "normal",
    );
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
  const base: readonly SectionEntry[] = [
    textEntry("1:0"),
    tool(null, "2:0"),
    { ...textEntry("3:0"), nested: true },
    { ...tool(null, "4:0"), nested: true },
  ];

  test.each<[string, SectionEntry]>([
    ["an end", endEntry("9:0", true)],
    ["an error end", endEntry("9:0", false)],
    ["a statement", textEntry("9:0")],
    ["a nested statement", textEntry("9:0", true)],
    ["a nested tool call", { ...tool(null, "9:0"), nested: true }],
    ["a tool call", tool(null, "9:0")],
  ])(
    "leaves the layout of the earlier rows unchanged after %s",
    (_case, added) => {
      const before = rowLayoutsOf(membersOf(base));
      const after = rowLayoutsOf(membersOf([...base, added]));
      expect(after.slice(0, base.length)).toEqual(Array.from(before));
    },
  );

  test("leaves the layout of the earlier rows unchanged for every prefix of a log", () => {
    const full: readonly SectionEntry[] = [
      ...base,
      endEntry("5:0", false),
      textEntry("7:0", true),
    ];
    const layouts = rowLayoutsOf(membersOf(full));
    const stable = full.every((_entry, length) =>
      rowLayoutsOf(membersOf(full.slice(0, length))).every(
        (layout, index) =>
          JSON.stringify(layout) === JSON.stringify(layouts[index]),
      ),
    );
    expect(stable).toBe(true);
  });

  test("leaves an earlier section unchanged when a launch is appended", () => {
    const sections = (entries: readonly WorkLogEntry[]) =>
      logBlocksOf(entries).sections.map((section) =>
        rowLayoutsOf(section.members),
      );
    const log: readonly WorkLogEntry[] = [launchEntry("0:0"), ...base];
    const before = sections(log);
    const after = sections([
      ...log,
      launchEntry("9:0", "fixing"),
      textEntry("10:0"),
    ]);
    expect(after[0]).toEqual(before[0]);
  });
});

describe("linkedStatementId", () => {
  const MESSAGE = "Which of the two coupons should stay?";
  const statement = (id: string, text: string, overrides = {}) => ({
    ...textEntry(id),
    text,
    ...overrides,
  });
  const stop = {
    id: "stop-1",
    agentMessage: MESSAGE,
    agentMessageTruncated: false,
  };
  const run = { inputRequest: { id: "stop-1" } };
  const entries: readonly WorkLogEntry[] = [
    launchEntry("0:0"),
    statement("1:0", "Let me look."),
    tool(null, "2:0"),
    statement("3:0", MESSAGE),
    endEntry("4:0", true),
  ];

  test("picks the last statement when it is the text shown on the status tab", () => {
    expect(linkedStatementId({ stop, run, entries })).toBe("3:0");
  });

  test("picks nothing when no card is shown", () => {
    expect(linkedStatementId({ stop: null, run, entries })).toBeNull();
  });

  test("picks nothing for a run that stopped for another request", () => {
    expect(
      linkedStatementId({
        stop,
        run: { inputRequest: { id: "stop-0" } },
        entries,
      }),
    ).toBeNull();
  });

  test("picks nothing for a run that did not stop", () => {
    expect(
      linkedStatementId({ stop, run: { inputRequest: null }, entries }),
    ).toBeNull();
  });

  test("picks nothing when no run is shown", () => {
    expect(linkedStatementId({ stop, run: null, entries })).toBeNull();
  });

  test("picks nothing when the card has no message", () => {
    expect(
      linkedStatementId({
        stop: { ...stop, agentMessage: null },
        run,
        entries,
      }),
    ).toBeNull();
  });

  test("picks nothing when the card shows only the end of a long message", () => {
    expect(
      linkedStatementId({
        stop: { ...stop, agentMessageTruncated: true },
        run,
        entries,
      }),
    ).toBeNull();
  });

  test("picks nothing when the statement was cut", () => {
    const cut: readonly WorkLogEntry[] = [
      launchEntry("0:0"),
      statement("1:0", MESSAGE, { cut: true }),
    ];
    expect(linkedStatementId({ stop, run, entries: cut })).toBeNull();
  });

  test("picks nothing when the statement differs in a single character", () => {
    const other: readonly WorkLogEntry[] = [
      launchEntry("0:0"),
      statement("1:0", `${MESSAGE} `),
    ];
    expect(linkedStatementId({ stop, run, entries: other })).toBeNull();
  });

  test("picks nothing when an earlier statement is the same text but a later one differs", () => {
    const later: readonly WorkLogEntry[] = [
      launchEntry("0:0"),
      statement("1:0", MESSAGE),
      statement("2:0", "Something else."),
    ];
    expect(linkedStatementId({ stop, run, entries: later })).toBeNull();
  });

  test("ignores a nested statement after the last top-level one", () => {
    const withNested: readonly WorkLogEntry[] = [
      launchEntry("0:0"),
      statement("1:0", MESSAGE),
      statement("2:0", MESSAGE, { nested: true }),
    ];
    expect(linkedStatementId({ stop, run, entries: withNested })).toBe("1:0");
  });

  test("picks nothing when only a nested statement has the text", () => {
    const nestedOnly: readonly WorkLogEntry[] = [
      launchEntry("0:0"),
      statement("1:0", MESSAGE, { nested: true }),
    ];
    expect(linkedStatementId({ stop, run, entries: nestedOnly })).toBeNull();
  });

  test("picks nothing for a log without statements", () => {
    const toolsOnly: readonly WorkLogEntry[] = [
      launchEntry("0:0"),
      tool(null, "1:0"),
      thinkingEntry("2:0"),
    ];
    expect(linkedStatementId({ stop, run, entries: toolsOnly })).toBeNull();
  });
});

describe("revealTargetOf", () => {
  const entries: readonly WorkLogEntry[] = [
    launchEntry("0:0", "preparing"),
    textEntry("1:0"),
    endEntry("2:0", true),
    launchEntry("3:0", "implementing"),
    textEntry("4:0"),
    tool(null, "5:0"),
    textEntry("6:0", true),
    endEntry("7:0", true),
  ];
  const ask = {
    focusLast: true,
    loaded: true,
    revealedRunId: null,
    runId: "run-1",
    entries,
  };

  test("points at the last statement that is not nested", () => {
    expect(revealTargetOf(ask)?.entryId).toBe("4:0");
  });

  test("points at the section that holds the statement", () => {
    expect(revealTargetOf(ask)?.sectionId).toBe("3:0");
  });

  test("has no section for a statement before the first launch", () => {
    expect(
      revealTargetOf({ ...ask, entries: [textEntry("0:0")] })?.sectionId,
    ).toBeNull();
  });

  test("does nothing when the last statement was not asked for", () => {
    expect(revealTargetOf({ ...ask, focusLast: false })).toBeNull();
  });

  test("does nothing once the run has been revealed", () => {
    expect(revealTargetOf({ ...ask, revealedRunId: "run-1" })).toBeNull();
  });

  test("reveals again for another run", () => {
    expect(revealTargetOf({ ...ask, revealedRunId: "run-0" })?.entryId).toBe(
      "4:0",
    );
  });

  test("goes to the top for a log that is read but has no statement", () => {
    expect(
      revealTargetOf({ ...ask, entries: [launchEntry("0:0"), tool(null)] }),
    ).toEqual({ entryId: null, sectionId: null });
  });

  test("goes to the top for a log that is read but empty", () => {
    expect(revealTargetOf({ ...ask, entries: [] })).toEqual({
      entryId: null,
      sectionId: null,
    });
  });

  test("does nothing while the log is not read", () => {
    expect(revealTargetOf({ ...ask, loaded: false, entries: [] })).toBeNull();
  });
});
