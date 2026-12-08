import { describe, expect, test } from "bun:test";

import {
  PR_TEXT_FORMAT,
  SETUP_PR_TEXT_FORMAT,
} from "@/server/infrastructure/agent/pr-text";

describe("PR_TEXT_FORMAT.parse", () => {
  test("reads the title and the body", () => {
    const value = { title: " feat: add search ", body: "## 何を変えたか" };

    expect(PR_TEXT_FORMAT.parse(value)).toEqual({
      title: "feat: add search",
      body: "## 何を変えたか",
    });
  });

  test.each([
    ["nothing", undefined],
    ["not an object", "feat: add search"],
    ["no body", { title: "feat: add search" }],
    ["no title", { body: "text" }],
    ["blank title", { title: "  ", body: "text" }],
    ["title is not a string", { title: 1, body: "text" }],
  ])("returns undefined (%s)", (_case, value) => {
    expect(PR_TEXT_FORMAT.parse(value)).toBeUndefined();
  });
});

describe("SETUP_PR_TEXT_FORMAT.parse", () => {
  const value = {
    title: " chore: add config ",
    body: "## 何を変えたか",
    reviewPoints: ["CI でだけ動く検証を入れていない"],
    excluded: [{ run: "bun e2e", reason: "secrets が要る" }],
  };

  test("reads the title", () => {
    expect(SETUP_PR_TEXT_FORMAT.parse(value)?.title).toBe("chore: add config");
  });

  test("reads the points that need a decision", () => {
    expect(SETUP_PR_TEXT_FORMAT.parse(value)?.reviewPoints).toEqual([
      "CI でだけ動く検証を入れていない",
    ]);
  });

  test("reads the commands that were left out with the reasons", () => {
    expect(SETUP_PR_TEXT_FORMAT.parse(value)?.excluded).toEqual([
      { run: "bun e2e", reason: "secrets が要る" },
    ]);
  });

  test.each([
    ["nothing", undefined],
    ["only a title and a body", { title: "chore: add config", body: "" }],
    ["blank title", { ...value, title: " " }],
    ["a point that is not a string", { ...value, reviewPoints: [1] }],
    [
      "a left out command without a reason",
      { ...value, excluded: [{ run: "x" }] },
    ],
  ])("returns undefined (%s)", (_case, input) => {
    expect(SETUP_PR_TEXT_FORMAT.parse(input)).toBeUndefined();
  });
});
