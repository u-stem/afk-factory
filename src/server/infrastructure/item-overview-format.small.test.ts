import { describe, expect, test } from "bun:test";

import { expectForAll } from "@tools/test-support/property.test-support";
import {
  array,
  constant,
  constantFrom,
  oneof,
  option,
  record,
} from "fast-check";

import {
  ITEM_OVERVIEW_BLOCKS_MAX,
  readItemOverview,
} from "@/server/domain/item-overview";
import { OVERVIEW_SIZES, OVERVIEW_TONES } from "@/server/domain/overview";
import {
  ITEM_OVERVIEW_FORMAT,
  parseStoredItemOverview,
} from "@/server/infrastructure/item-overview-format";

const OVERVIEW = {
  before: "It stops.",
  after: "It retries.",
  blocks: [
    {
      kind: "list",
      title: "Not covered",
      items: ["Login"],
    },
  ],
};

describe("ITEM_OVERVIEW_FORMAT", () => {
  test("reads an answer in the shape", () => {
    expect<unknown>(ITEM_OVERVIEW_FORMAT.parse(OVERVIEW)).toEqual(OVERVIEW);
  });

  test.each<[string, unknown]>([
    ["with questions", { ...OVERVIEW, questions: [] }],
    [
      "with a sentence that is too long",
      { ...OVERVIEW, before: "a".repeat(OVERVIEW_SIZES.change + 1) },
    ],
    [
      "with more parts than an overview of a description may have",
      {
        ...OVERVIEW,
        blocks: Array.from(
          { length: ITEM_OVERVIEW_BLOCKS_MAX + 1 },
          () => OVERVIEW.blocks[0],
        ),
      },
    ],
  ])("refuses an answer %s", (_name, value) => {
    expect(ITEM_OVERVIEW_FORMAT.parse(value)).toBeUndefined();
  });
});

describe("parseStoredItemOverview", () => {
  test("reads back what was stored", () => {
    expect<unknown>(parseStoredItemOverview(JSON.stringify(OVERVIEW))).toEqual(
      OVERVIEW,
    );
  });

  test.each(["{}", "not JSON"])("reads nothing from %s", (text) => {
    expect(parseStoredItemOverview(text)).toBeNull();
  });

  // 空白だけの文は、頼む形を通るが、1行に整えると空になる。
  const text = constantFrom("Login", " ", "\u200b", "a\nb");
  const note = option(text);
  const mark = record({ text, tone: constantFrom(...OVERVIEW_TONES) });
  const list = <T>(item: Parameters<typeof array<T>>[0], minLength: number) =>
    array(item, { minLength, maxLength: 3 });
  const branch = record({
    when: mark,
    action: text,
    note,
    result: option(mark),
  });
  const block = oneof(
    record({
      kind: constant("flow"),
      title: text,
      trunk: list(mark, 1),
      branches: list(branch, 0),
    }),
    record({
      kind: constant("steps"),
      title: text,
      items: list(record({ text, note }), 2),
    }),
    record({
      kind: constant("numbers"),
      title: text,
      items: list(record({ value: text, note: text }), 1),
    }),
    record({ kind: constant("list"), title: text, items: list(text, 1) }),
    record({
      kind: constant("table"),
      title: text,
      head: list(text, 2),
      rows: list(list(mark, 2), 1),
    }),
    record({ kind: constant("diagram"), title: text, source: text }),
  );

  test("reads back every overview that was kept from an answer", async () => {
    await expectForAll(
      record({ before: text, after: text, blocks: list(block, 1) }),
      (answer) => {
        const kept = readItemOverview(ITEM_OVERVIEW_FORMAT.parse(answer));
        return (
          kept === undefined ||
          Bun.deepEquals(parseStoredItemOverview(JSON.stringify(kept)), kept)
        );
      },
    );
  });
});
