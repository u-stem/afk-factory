import { describe, expect, test } from "bun:test";

import { z } from "zod";

import { draftToReturn, parseStored } from "@/client/lib/draft";

describe("parseStored", () => {
  const schema = z.strictObject({ title: z.string() });

  test("reads a stored value of the shape", () => {
    expect(parseStored('{"title":"A"}', schema)).toEqual({ title: "A" });
  });

  test.each([
    ["nothing stored", null],
    ["a value that is not JSON", "{"],
    ["a value of another shape", '{"title":1}'],
  ])("reads nothing from %s", (_case, saved) => {
    expect(parseStored(saved, schema)).toBeUndefined();
  });
});

describe("draftToReturn", () => {
  test.each([
    ["returns the taken draft when none is stored", "taken", null, "taken"],
    ["keeps a draft stored since", "taken", "since", null],
    ["returns nothing when nothing was taken", null, null, null],
  ])("%s", (_case, taken, current, expected) => {
    expect(draftToReturn(taken, current)).toBe(expected);
  });
});
