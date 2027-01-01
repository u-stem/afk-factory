import { describe, expect, test } from "bun:test";

import type { SectionItem } from "@/client/features/work-items/lib/detail-section-item";
import {
  type StatusTone,
  statusToneOf,
} from "@/client/features/work-items/lib/status-tone";

function item(
  status: SectionItem["status"],
  rest: Partial<Omit<SectionItem, "status">> = {},
): SectionItem {
  return {
    status,
    postMergeProblem: null,
    findingFixWait: null,
    factoryWait: null,
    childrenProgress: null,
    ...rest,
  };
}

describe("statusToneOf", () => {
  test.each<[string, SectionItem, StatusTone]>([
    ["waiting for an answer", item("awaiting_input"), "call"],
    ["failed", item("failed"), "call"],
    ["waiting for a merge", item("in_review"), "call"],
    [
      "CI failed after the merge",
      { ...item("merge_checking"), postMergeProblem: "ci_failed" },
      "call",
    ],
  ])(
    "calls for the person when the next move is theirs (%s)",
    (_case, given, expected) => {
      expect(statusToneOf(given, undefined)).toBe(expected);
    },
  );

  test.each<[string, SectionItem]>([
    ["running", item("running")],
    ["waiting to start", item("todo")],
    ["CI runs after the merge", item("merge_checking")],
    [
      "findings are being fixed",
      item("reported", { findingFixWait: "fix_running" }),
    ],
  ])("is live while the factory moves next (%s)", (_case, given) => {
    expect(statusToneOf(given, undefined)).toBe("live");
  });

  test("calls for the person while a design waits to be confirmed", () => {
    expect(
      statusToneOf(item("paused"), {
        resumeRequested: false,
      }),
    ).toBe("call");
  });

  test("is live once the person has let a paused run go on", () => {
    expect(
      statusToneOf(item("paused"), {
        resumeRequested: true,
      }),
    ).toBe("live");
  });

  test.each<[string, SectionItem]>([
    ["done", item("done")],
    ["canceled", item("canceled")],
    ["on hold", item("on_hold")],
  ])("is quiet when nobody moves next (%s)", (_case, given) => {
    expect(statusToneOf(given, undefined)).toBe("quiet");
  });
});
