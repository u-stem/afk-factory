import { describe, expect, test } from "bun:test";

import type { ConfigIssue } from "@/client/features/work-items/api/work-items-api";
import {
  configIssueText,
  omittedConfigIssuesText,
} from "@/client/features/work-items/lib/config-issue-text";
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
      { kind: "shape", path: "", problem: "invalid" },
      "ファイル全体の形が違います",
    ],
    [
      "ファイル全体の形が違う(空)",
      { kind: "shape", path: "", problem: "empty" },
      "ファイル全体の形が違います",
    ],
    [
      "場所がない",
      { kind: "shape", path: "checks", problem: "missing" },
      "`checks` がありません",
    ],
    [
      "場所が空",
      { kind: "shape", path: "checks", problem: "empty" },
      "`checks` が空です",
    ],
    [
      "場所の形が違う",
      { kind: "shape", path: "checks.0.run", problem: "invalid" },
      "`checks.0.run` の形が違います",
    ],
  ])("%s", (_name, issue, expected) => {
    expect(text(configIssueText(issue))).toBe(expected);
  });

  test("keeps a path with a backquote as one name part", () => {
    expect(
      configIssueText({ kind: "shape", path: "a`b", problem: "invalid" }),
    ).toEqual([
      { text: "a`b", code: true },
      { text: " の形が違います", code: false },
    ]);
  });
});

describe("omittedConfigIssuesText", () => {
  test("counts the places left out of the list", () => {
    expect(omittedConfigIssuesText(3)).toBe("ほか 3 か所");
  });

  test("adds no line when nothing was left out", () => {
    expect(omittedConfigIssuesText(0)).toBeUndefined();
  });
});
