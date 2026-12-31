import { describe, expect, test } from "bun:test";

import {
  type Overview,
  type OverviewBlock,
  tidyOverview,
} from "@/server/domain/overview";

const mark = (text: string) => ({ text, tone: "plain" }) as const;

const TAGS: OverviewBlock = {
  kind: "list",
  title: "Not covered",
  items: ["Login"],
};

const draft = (...blocks: readonly OverviewBlock[]): Overview => ({
  before: "It stops.",
  after: "It retries.",
  blocks,
});

// 部品を1つだけ持つ答えを整える。
const read = (block: OverviewBlock) => tidyOverview(draft(block))?.blocks[0];

describe("tidyOverview", () => {
  test("keeps an answer whose fields are all filled", () => {
    const flow: OverviewBlock = {
      kind: "flow",
      title: "Flow",
      trunk: [mark("Failure")],
      branches: [
        {
          when: mark("Network"),
          action: "Try again",
          note: "Twice at most",
          result: mark("Goes on"),
        },
      ],
    };

    const steps: OverviewBlock = {
      kind: "steps",
      title: "Order",
      items: [
        { text: "Type a name", note: null },
        { text: "Filter", note: "At once" },
      ],
    };
    const numbers: OverviewBlock = {
      kind: "numbers",
      title: "Limits",
      items: [{ value: "2 times", note: "In one run" }],
    };
    const full = draft(flow, steps, numbers, TAGS);

    expect(tidyOverview(full)).toEqual(full);
  });

  test.each<[string, Partial<Overview>]>([
    ["what happens now", { before: " " }],
    ["what happens after", { after: "\u200b" }],
    ["any part", { blocks: [] }],
  ])("reads nothing from an answer without %s", (_name, empty) => {
    expect(tidyOverview({ ...draft(TAGS), ...empty })).toBeUndefined();
  });

  test("writes a text over several lines in one line, without hidden characters", () => {
    expect(
      tidyOverview({ ...draft(TAGS), before: "It\nstops\u202e." })?.before,
    ).toBe("It stops.");
  });

  test.each<[string, OverviewBlock]>([
    ["flow", { kind: "flow", title: "Flow", trunk: [mark(" ")], branches: [] }],
    [
      "steps",
      { kind: "steps", title: "Order", items: [{ text: " ", note: "n" }] },
    ],
    [
      "numbers",
      { kind: "numbers", title: "Limits", items: [{ value: " ", note: "n" }] },
    ],
    ["list", { kind: "list", title: "Not covered", items: [" "] }],
    [
      "table",
      { kind: "table", title: "Cases", head: ["A", "B"], rows: [[mark("1")]] },
    ],
    ["diagram", { kind: "diagram", title: "Parts", source: "\n" }],
  ])("drops a part of the kind %s without content", (_kind, block) => {
    expect(tidyOverview(draft(TAGS, block))).toEqual(draft(TAGS));
  });

  test("drops the rows of a table that do not fit its head", () => {
    expect(
      read({
        kind: "table",
        title: "Cases",
        head: ["Case", "Result"],
        rows: [[mark("1")], [mark("2"), mark("ok")]],
      }),
    ).toMatchObject({ rows: [[mark("2"), mark("ok")]] });
  });

  test("drops the branches without a case or an action", () => {
    const branch = { note: null, result: null } as const;

    expect(
      read({
        kind: "flow",
        title: "Flow",
        trunk: [mark("Start")],
        branches: [
          { ...branch, when: mark(" "), action: "Stop" },
          { ...branch, when: mark("Empty"), action: " " },
          { ...branch, when: mark("Full"), action: "Go on" },
        ],
      }),
    ).toMatchObject({ branches: [{ when: mark("Full") }] });
  });

  test("reads an empty note and an empty result as none", () => {
    expect(
      read({
        kind: "flow",
        title: "Flow",
        trunk: [mark("Start")],
        branches: [
          { when: mark("Full"), action: "Go on", note: " ", result: mark(" ") },
        ],
      }),
    ).toMatchObject({ branches: [{ note: null, result: null }] });
  });

  test("drops the row of a table that has an empty cell", () => {
    expect(
      read({
        kind: "table",
        title: "Cases",
        head: ["Case", "Result"],
        rows: [
          [mark("1"), mark(" ")],
          [mark("2"), mark("ok")],
        ],
      }),
    ).toMatchObject({ rows: [[mark("2"), mark("ok")]] });
  });

  test("takes the hidden characters out of the source of a diagram", () => {
    expect(
      read({
        kind: "diagram",
        title: "Parts",
        source: "flowchart LR\n  a\u202e --> b",
      }),
    ).toMatchObject({ source: "flowchart LR\n  a --> b" });
  });

  test("keeps the source of a diagram over its lines", () => {
    const diagram: OverviewBlock = {
      kind: "diagram",
      title: "Parts",
      source: "flowchart LR\n  a --> b",
    };

    expect(read(diagram)).toEqual(diagram);
  });
});
