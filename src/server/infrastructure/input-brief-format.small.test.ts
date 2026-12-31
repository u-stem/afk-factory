import { describe, expect, test } from "bun:test";

import { expectForAll } from "@tools/test-support/property.test-support";
import {
  array,
  constantFrom,
  integer,
  option,
  record,
  string,
} from "fast-check";

import {
  BRIEF_KINDS,
  BRIEF_SIZES,
  readBrief,
} from "@/server/domain/input-brief";
import {
  INPUT_BRIEF_FORMAT,
  parseStoredBrief,
} from "@/server/infrastructure/input-brief-format";

const BRIEF = {
  kind: "decide",
  headline: "A check cannot write its cache.",
  facts: ["The fix is done"],
  questions: [
    {
      text: "Where to fix it?",
      options: ["The factory"],
      recommended: 1,
      reason: "The repository stays as it is.",
    },
  ],
};

describe("INPUT_BRIEF_FORMAT", () => {
  test("reads an answer in its shape", () => {
    expect<unknown>(INPUT_BRIEF_FORMAT.parse(BRIEF)).toEqual(BRIEF);
  });

  test.each<[string, unknown]>([
    ["an unknown kind", { ...BRIEF, kind: "done" }],
    [
      "a headline that is too long",
      { ...BRIEF, headline: "a".repeat(BRIEF_SIZES.headline + 1) },
    ],
    [
      "too many facts",
      { ...BRIEF, facts: Array(BRIEF_SIZES.facts + 1).fill("a") },
    ],
    ["a field that was not asked", { ...BRIEF, more: "a" }],
  ])("does not read %s", (_name, answer) => {
    expect(INPUT_BRIEF_FORMAT.parse(answer)).toBeUndefined();
  });

  test("asks for the kinds of the domain", () => {
    expect(INPUT_BRIEF_FORMAT.jsonSchema).toContain(
      JSON.stringify([...BRIEF_KINDS]),
    );
  });
});

describe("parseStoredBrief", () => {
  test.each([
    ["nothing was stored", null],
    ["the text is not JSON", "{"],
    ["the text has another shape", '{"kind":"decide"}'],
  ])("is null when %s", (_name, text) => {
    expect(parseStoredBrief(text)).toBeNull();
  });

  test("reads back every brief that was kept from an answer", async () => {
    const text = string({ maxLength: 12 });
    await expectForAll(
      record({
        kind: constantFrom(...BRIEF_KINDS),
        headline: text,
        facts: array(text, { maxLength: BRIEF_SIZES.facts }),
        questions: array(
          record({
            text,
            options: array(text, { maxLength: 4 }),
            recommended: option(integer({ min: -1, max: 5 })),
            reason: text,
          }),
          { maxLength: 3 },
        ),
      }),
      (answer) => {
        const kept = readBrief(INPUT_BRIEF_FORMAT.parse(answer));
        return (
          kept === undefined ||
          Bun.deepEquals(parseStoredBrief(JSON.stringify(kept)), kept)
        );
      },
    );
  });
});
