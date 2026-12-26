import { describe, expect, test } from "bun:test";

import {
  type StatusTone,
  statusToneOf,
} from "@/client/features/work-items/lib/status-tone";
import type { TabItem } from "@/client/lib/list-tabs";

function item(
  status: TabItem["status"],
  rest: Partial<Omit<TabItem, "status">> = {},
): TabItem {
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
  test.each<[string, TabItem, StatusTone]>([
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
      expect(statusToneOf(given)).toBe(expected);
    },
  );

  test.each<[string, TabItem]>([
    ["running", item("running")],
    ["waiting to start", item("todo")],
    ["CI runs after the merge", item("merge_checking")],
    [
      "findings are being fixed",
      item("reported", { findingFixWait: "fix_running" }),
    ],
  ])("is live while the factory moves next (%s)", (_case, given) => {
    expect(statusToneOf(given)).toBe("live");
  });

  test.each<[string, TabItem]>([
    ["done", item("done")],
    ["canceled", item("canceled")],
    ["on hold", item("on_hold")],
  ])("is quiet when nobody moves next (%s)", (_case, given) => {
    expect(statusToneOf(given)).toBe("quiet");
  });
});
