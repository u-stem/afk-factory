import { describe, expect, test } from "bun:test";

import { OVERVIEW_SIZES } from "@/server/domain/design-overview";
import {
  DESIGN_OVERVIEW_FORMAT,
  parseStoredOverview,
} from "@/server/infrastructure/design-overview-format";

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

describe("DESIGN_OVERVIEW_FORMAT", () => {
  test("reads an answer in the shape", () => {
    expect<unknown>(DESIGN_OVERVIEW_FORMAT.parse(OVERVIEW)).toEqual(OVERVIEW);
  });

  test.each<[string, unknown]>([
    ["without the parts", { ...OVERVIEW, blocks: undefined }],
    ["with an unknown field", { ...OVERVIEW, extra: 1 }],
    [
      "with a sentence that is too long",
      { ...OVERVIEW, before: "a".repeat(OVERVIEW_SIZES.change + 1) },
    ],
    [
      "with too many parts",
      {
        ...OVERVIEW,
        blocks: Array.from(
          { length: OVERVIEW_SIZES.blocks + 1 },
          () => OVERVIEW.blocks[0],
        ),
      },
    ],
  ])("refuses an answer %s", (_name, value) => {
    expect(DESIGN_OVERVIEW_FORMAT.parse(value)).toBeUndefined();
  });

  test("asks for the kinds of parts in its schema", () => {
    expect(DESIGN_OVERVIEW_FORMAT.jsonSchema).toContain('"const":"flow"');
  });
});

describe("parseStoredOverview", () => {
  test("reads back a stored overview", () => {
    expect<unknown>(parseStoredOverview(JSON.stringify(OVERVIEW))).toEqual(
      OVERVIEW,
    );
  });

  test.each<[string, string | null]>([
    ["no value", null],
    ["a text that is not JSON", "{"],
    ["another shape", "[]"],
  ])("reads nothing from %s", (_name, text) => {
    expect(parseStoredOverview(text)).toBeUndefined();
  });
});
