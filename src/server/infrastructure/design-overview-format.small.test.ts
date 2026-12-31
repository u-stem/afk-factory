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
  OVERVIEW_SIZES,
  OVERVIEW_TONES,
  readOverview,
} from "@/server/domain/design-overview";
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
    record({ kind: constant("tags"), title: text, items: list(mark, 1) }),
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
        const kept = readOverview(DESIGN_OVERVIEW_FORMAT.parse(answer));
        return (
          kept === undefined ||
          Bun.deepEquals(parseStoredOverview(JSON.stringify(kept)), kept)
        );
      },
    );
  });
});
