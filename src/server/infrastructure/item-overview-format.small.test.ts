import { describe, expect, test } from "bun:test";

import { expectForAll } from "@tools/test-support/property.test-support";
import {
  array,
  boolean,
  constant,
  constantFrom,
  oneof,
  option,
  record,
} from "fast-check";

import {
  ITEM_OVERVIEW_SIZES,
  type ItemOverview,
  readItemOverview,
} from "@/server/domain/item-overview";
import {
  ITEM_OVERVIEW_FORMAT,
  parseStoredItemOverview,
} from "@/server/infrastructure/item-overview-format";

const OVERVIEW: ItemOverview = {
  before: "It stops",
  after: "It retries",
  changes: ["The log tells why"],
  figure: {
    kind: "flow",
    title: "After a failure",
    omits: false,
    trunk: [{ text: "Fails", by: "app" }],
    branches: [{ when: "Network", action: "Tries again" }],
  },
  cautions: [],
  undecided: [],
  notDoing: [],
};

describe("ITEM_OVERVIEW_FORMAT", () => {
  test("reads an answer in the shape", () => {
    expect(ITEM_OVERVIEW_FORMAT.parse(OVERVIEW)).toEqual(OVERVIEW);
  });

  test("reads a sentence that is a little longer than it was asked for", () => {
    const longer = {
      ...OVERVIEW,
      before: "a".repeat(ITEM_OVERVIEW_SIZES.change + 1),
    };

    expect(ITEM_OVERVIEW_FORMAT.parse(longer)).toEqual(longer);
  });

  test.each<[string, unknown]>([
    ["with questions", { ...OVERVIEW, questions: [] }],
    [
      "with a sentence that is much too long",
      { ...OVERVIEW, before: "a".repeat(ITEM_OVERVIEW_SIZES.change * 2) },
    ],
    [
      "with more changes than it was asked for",
      {
        ...OVERVIEW,
        changes: Array.from(
          { length: ITEM_OVERVIEW_SIZES.changes + 1 },
          () => "The log tells why",
        ),
      },
    ],
  ])("refuses an answer %s", (_name, value) => {
    expect(ITEM_OVERVIEW_FORMAT.parse(value)).toBeUndefined();
  });
});

describe("parseStoredItemOverview", () => {
  test("reads back what was stored", () => {
    expect(parseStoredItemOverview(JSON.stringify(OVERVIEW))).toEqual(OVERVIEW);
  });

  test.each(["{}", "not JSON"])("reads nothing from %s", (text) => {
    expect(parseStoredItemOverview(text)).toBeNull();
  });

  // 空白だけの文は、頼む形を通るが、1行に整えると空になる。
  const text = constantFrom("Login", " ", "\u200b", "a\nb");
  const list = <T>(item: Parameters<typeof array<T>>[0], minLength = 0) =>
    array(item, { minLength, maxLength: 2 });
  const caption = { title: text, omits: boolean() };
  const figure = oneof(
    record({
      kind: constant("flow"),
      ...caption,
      trunk: list(record({ text, by: constantFrom("app", "you") }), 1),
      branches: list(record({ when: text, action: text })),
    }),
    record({
      kind: constant("table"),
      ...caption,
      head: list(text, 2),
      rows: list(record({ cells: list(text, 2) }), 1),
    }),
  );

  test("reads back every overview that was kept from an answer", async () => {
    await expectForAll(
      record({
        before: text,
        after: text,
        changes: list(text),
        figure: option(figure),
        cautions: list(text),
        undecided: list(text),
        notDoing: list(text),
      }),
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
