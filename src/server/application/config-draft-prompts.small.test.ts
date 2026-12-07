import { describe, expect, test } from "bun:test";

import {
  DRAFT_TASK,
  draftFixPrompt,
} from "@/server/application/config-draft-prompts";

describe("DRAFT_TASK", () => {
  test.each([
    ["lockfile", "--frozen-lockfile"],
    ["no fixes", "--fix"],
    ["no secrets", "secrets"],
    ["existing scripts", "既にあるスクリプト"],
    ["servers", "起動して止めて"],
    ["shell symbols", "シェルの記号"],
    ["sources from the list", "一覧にあるパス"],
  ])("states the rule (%s)", (_case, phrase) => {
    expect(DRAFT_TASK).toContain(phrase);
  });
});

describe("draftFixPrompt", () => {
  test("lists each place and kind of the issues", () => {
    expect(
      draftFixPrompt([
        { path: "checks.0.run", code: "invalid_format" },
        { path: "", code: "unrecognized_keys" },
      ]),
    ).toBe(
      "前の答えは、決まった形に合いませんでした。次の場所を直して、もう一度、同じ形で答えてください。\n- checks.0.run: invalid_format\n- (全体): unrecognized_keys",
    );
  });
});
