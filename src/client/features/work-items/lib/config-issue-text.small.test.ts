import { describe, expect, test } from "bun:test";

import type { ConfigIssue } from "@/client/features/work-items/api/work-items-api";
import { configIssueText } from "@/client/features/work-items/lib/config-issue-text";

describe("configIssueText", () => {
  test.each<[string, ConfigIssue, string]>([
    ["JSON として読めない", { kind: "json" }, "JSON として読めません"],
    [
      "ファイル全体の形が違う",
      { kind: "shape", path: "" },
      "ファイル全体の形が違います",
    ],
    [
      "場所の形が違う",
      { kind: "shape", path: "checks.0.command" },
      "`checks.0.command` の形が違います",
    ],
  ])("%s", (_name, issue, expected) => {
    expect(configIssueText(issue)).toBe(expected);
  });
});
