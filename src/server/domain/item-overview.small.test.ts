import { describe, expect, test } from "bun:test";

import {
  ITEM_OVERVIEW_MIN_LENGTH,
  type ItemOverview,
  readItemOverview,
  wantsItemOverview,
} from "@/server/domain/item-overview";
import type { WorkItem } from "@/server/domain/work-item";

const LONG = "あ".repeat(ITEM_OVERVIEW_MIN_LENGTH);

const OVERVIEW: ItemOverview = {
  before: "It stops",
  after: "It retries",
  changes: ["The log tells why"],
  figure: {
    kind: "table",
    title: "After a failure",
    omits: false,
    head: ["Failure", "What happens"],
    rows: [{ cells: ["Network", "Tries again"] }],
  },
  cautions: ["It costs twice as much"],
  undecided: ["How often it tries"],
  notDoing: ["A login is not repeated"],
};

const read = (changed: Partial<ItemOverview>) =>
  readItemOverview({ ...OVERVIEW, ...changed });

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

  test.each<[string, Partial<ItemOverview>]>([
    ["what happens now", { before: " " }],
    ["what happens after", { after: "\u200b" }],
  ])("reads nothing from an answer without %s", (_name, empty) => {
    expect(read(empty)).toBeUndefined();
  });

  test("writes a text over several lines in one line, without hidden characters and marks of code", () => {
    expect(read({ before: "It\nstops\u202e `npm test`" })?.before).toBe(
      "It stops npm test",
    );
  });

  test.each(["changes", "cautions", "undecided", "notDoing"] as const)(
    "drops the items of %s that have no visible words",
    (field) => {
      expect(read({ [field]: [" ", "Kept"] })?.[field]).toEqual(["Kept"]);
    },
  );

  test("keeps a flow", () => {
    const figure: ItemOverview["figure"] = {
      kind: "flow",
      title: "After a failure",
      omits: false,
      trunk: [{ text: "Fails", by: "app" }],
      branches: [{ when: "Network", action: "Tries again" }],
    };

    expect(read({ figure })?.figure).toEqual(figure);
  });

  test("leaves out the row of a table that has an empty cell", () => {
    const figure: ItemOverview["figure"] = {
      kind: "table",
      title: "After a failure",
      omits: false,
      head: ["Failure", "What happens"],
      rows: [{ cells: ["Network", "Tries again"] }, { cells: ["Login", " "] }],
    };

    expect(read({ figure })?.figure).toEqual({
      ...figure,
      omits: true,
      rows: [{ cells: ["Network", "Tries again"] }],
    });
  });

  test("does without a figure that has no content", () => {
    expect(
      read({
        figure: {
          kind: "flow",
          title: "After a failure",
          omits: false,
          trunk: [{ text: " ", by: "app" }],
          branches: [],
        },
      })?.figure,
    ).toBeNull();
  });
});
