import { describe, expect, test } from "bun:test";

import {
  ITEM_OVERVIEW_MIN_LENGTH,
  readItemOverview,
  wantsItemOverview,
} from "@/server/domain/item-overview";
import type { Overview } from "@/server/domain/overview";
import type { WorkItem } from "@/server/domain/work-item";

const LONG = "あ".repeat(ITEM_OVERVIEW_MIN_LENGTH);

const OVERVIEW: Overview = {
  before: "It stops.",
  after: "It retries.",
  blocks: [
    {
      kind: "tags",
      title: "Not covered",
      items: [{ text: "Login", tone: "plain" }],
    },
  ],
};

describe("wantsItemOverview", () => {
  test.each<
    [
      string,
      Partial<Pick<WorkItem, "kind" | "source" | "description">>,
      boolean,
    ]
  >([
    ["a long description", {}, true],
    [
      "a description one character shorter",
      { description: LONG.slice(1) },
      false,
    ],
    // 絵文字は、UTF-16 では2つと数えるが、1文字と数える。
    [
      "half as many characters that take two code units each",
      { description: "\u{1f600}".repeat(ITEM_OVERVIEW_MIN_LENGTH / 2) },
      false,
    ],
    ["the long request of an audit", { source: "audit" }, false],
    ["a review", { kind: "review" }, false],
    ["an investigation of a person", { kind: "investigation" }, true],
  ])("answers for %s", (_name, changed, expected) => {
    expect(
      wantsItemOverview({
        kind: "feature",
        source: "ui",
        description: LONG,
        ...changed,
      }),
    ).toBe(expected);
  });
});

describe("readItemOverview", () => {
  test("keeps an answer whose fields are all filled", () => {
    expect(readItemOverview(OVERVIEW)).toEqual(OVERVIEW);
  });

  test("reads nothing from an answer out of shape", () => {
    expect(readItemOverview(undefined)).toBeUndefined();
  });
});
