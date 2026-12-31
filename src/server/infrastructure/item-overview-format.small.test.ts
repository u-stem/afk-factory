import { describe, expect, test } from "bun:test";

import { ITEM_OVERVIEW_BLOCKS_MAX } from "@/server/domain/item-overview";
import { OVERVIEW_SIZES } from "@/server/domain/overview";
import {
  ITEM_OVERVIEW_FORMAT,
  parseStoredItemOverview,
} from "@/server/infrastructure/item-overview-format";

const OVERVIEW = {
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
});
