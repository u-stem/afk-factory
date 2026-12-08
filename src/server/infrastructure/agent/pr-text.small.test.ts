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

  // 上限を超えた答えは、決まった形でないものとして扱う。実行は失敗にしない。
  test.each([
    ["a title over the limit", { ...value, title: "t".repeat(257) }],
    ["a body over the limit", { ...value, body: "b".repeat(16_001) }],
    [
      "too many points",
      { ...value, reviewPoints: Array.from({ length: 11 }, () => "p") },
    ],
    ["a point over the limit", { ...value, reviewPoints: ["p".repeat(301)] }],
    [
      "too many left out commands",
      {
        ...value,
        excluded: Array.from({ length: 16 }, () => ({ run: "x", reason: "y" })),
      },
    ],
    [
      "a command over the limit",
      { ...value, excluded: [{ run: "x".repeat(201), reason: "y" }] },
    ],
    [
      "a reason over the limit",
      { ...value, excluded: [{ run: "x", reason: "y".repeat(201) }] },
    ],
  ])("returns undefined for %s", (_case, input) => {
    expect(SETUP_PR_TEXT_FORMAT.parse(input)).toBeUndefined();
  });

  test.each([
    ["the title", { ...value, title: "t".repeat(256) }],
    ["the body", { ...value, body: "b".repeat(16_000) }],
    [
      "the points",
      {
        ...value,
        reviewPoints: Array.from({ length: 10 }, () => "p".repeat(300)),
      },
    ],
    [
      "the left out commands",
      {
        ...value,
        excluded: Array.from({ length: 15 }, () => ({
          run: "x".repeat(200),
          reason: "y".repeat(200),
        })),
      },
    ],
  ])("accepts %s at the limit", (_case, input) => {
    expect(SETUP_PR_TEXT_FORMAT.parse(input)).toBeDefined();
  });

  test("tells the agent the limits in the JSON Schema", () => {
    expect(SETUP_PR_TEXT_FORMAT.jsonSchema).toContain('"maxItems":10');
  });
});
