import { describe, expect, test } from "bun:test";

import type { ConfigIssue } from "@/client/features/work-items/api/work-items-api";
import { configIssueText } from "@/client/features/work-items/lib/config-issue-text";
import type { TextPart } from "@/client/lib/text-parts";

// 片をつなぎ、名前の片をバッククォートで囲んだ文にする。どの片が名前かも確かめるため。
function text(parts: readonly TextPart[]): string {
  return parts
    .map((part) => (part.code ? `\`${part.text}\`` : part.text))
    .join("");
}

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
      { kind: "shape", path: "checks.0.run" },
      "`checks.0.run` の形が違います",
    ],
  ])("%s", (_name, issue, expected) => {
    expect(text(configIssueText(issue))).toBe(expected);
  });

  test("バッククォートを含む場所は、1つの名前の片のまま残る", () => {
    expect(configIssueText({ kind: "shape", path: "a`b" })).toEqual([
      { text: "a`b", code: true },
      { text: " の形が違います", code: false },
    ]);
  });
});
