import { expect, test } from "bun:test";

import { validateSavedFilterName } from "@/server/domain/saved-filter";

test("trims the name of a filter", () => {
  expect(validateSavedFilterName("  高い危険度　")).toEqual({
    ok: true,
    value: "高い危険度",
  });
});

test("takes a name of 40 letters", () => {
  expect(validateSavedFilterName("あ".repeat(40)).ok).toBe(true);
});

test.each([
  ["a blank name", "　 ", { field: "name", code: "required" }],
  [
    "a name that is too long",
    "あ".repeat(41),
    { field: "name", code: "too_long", max: 40 },
  ],
] as const)("refuses %s", (_name, input, error) => {
  expect(validateSavedFilterName(input)).toEqual({
    ok: false,
    errors: [error],
  });
});
