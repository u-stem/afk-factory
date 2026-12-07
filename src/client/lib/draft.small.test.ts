import { describe, expect, test } from "bun:test";

import { z } from "zod";

import { draftToReturn, otherDraftKeys, parseStored } from "@/client/lib/draft";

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

describe("otherDraftKeys", () => {
  test("lists the keys with the prefix except the kept one", () => {
    const keys = ["d:r1:a:1", "d:r1:a:2", "d:r2:b:1", "theme", "d:r1:b:1"];

    expect(otherDraftKeys(keys, "d:r1:", "d:r1:a:2")).toEqual([
      "d:r1:a:1",
      "d:r1:b:1",
    ]);
  });
});
