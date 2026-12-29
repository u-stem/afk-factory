import { describe, expect, test } from "bun:test";

import {
  filterDeletedMessage,
  filterRestoreFailureText,
  overwriteFailureText,
  savedActionsLabel,
  savedFilterFailureMessages,
  savedFilterStateOf,
} from "@/client/features/work-items/lib/saved-filter";
import { WORK_ONLY } from "@/client/features/work-items/lib/work-filter";

const BUGS = {
  id: "f-1",
  name: "Bugs",
  filter: [{ field: "kind", values: ["bug"] }],
} as const;

describe("savedFilterStateOf", () => {
  test("marks the saved filter that is chosen", () => {
    expect(
      savedFilterStateOf({ filter: BUGS.filter, savedId: "f-1" }, [BUGS]),
    ).toEqual({ current: BUGS, changed: false, chosen: "f-1" });
  });

  test("knows that its conditions were changed", () => {
    expect(savedFilterStateOf({ filter: [], savedId: "f-1" }, [BUGS])).toEqual({
      current: BUGS,
      changed: true,
      chosen: "",
    });
  });

  test.each([
    ["everything", [], "all"],
    ["the work", WORK_ONLY, "work"],
    ["conditions of its own", BUGS.filter, ""],
  ] as const)("marks %s", (_name, filter, chosen) => {
    expect(savedFilterStateOf({ filter, savedId: undefined }, [BUGS])).toEqual({
      current: undefined,
      changed: false,
      chosen,
    });
  });

  test("forgets a filter that was deleted", () => {
    expect(
      savedFilterStateOf({ filter: BUGS.filter, savedId: "f-2" }, [BUGS])
        .current,
    ).toBeUndefined();
  });
});

describe("savedFilterFailureMessages", () => {
  test.each([
    [{ field: "name", code: "required" }, "入力してください。"],
    [
      { field: "name", code: "too_long", max: 40 },
      "40文字以内で入力してください。",
    ],
    [{ field: "name", code: "name_taken" }, "同じ名前のフィルターがあります。"],
  ] as const)("writes %o under the field", (error, field) => {
    expect(
      savedFilterFailureMessages({
        ok: false,
        reason: "invalid",
        errors: [error],
      }),
    ).toEqual({ field, form: undefined });
  });

  test.each([
    ["not_found", "このフィルターは削除されています。"],
    ["network", expect.stringContaining("。")],
  ] as const)("writes %s near the button", (reason, form) => {
    expect(savedFilterFailureMessages({ ok: false, reason })).toEqual({
      field: undefined,
      form,
    });
  });

  test("does not blame the name for a body that the server refuses", () => {
    expect(
      savedFilterFailureMessages({
        ok: false,
        reason: "invalid",
        errors: [{ field: "filter", code: "invalid_type" }],
      }).field,
    ).toBeUndefined();
  });
});

test.each([
  ["not_found", "このフィルターは削除されています。別名で保存してください。"],
  ["network", "保存できませんでした。もう一度試してください。"],
] as const)("tells that a filter was not overwritten (%s)", (reason, text) => {
  expect(overwriteFailureText({ ok: false, reason })).toBe(text);
});

test("names the actions of a filter", () => {
  expect(savedActionsLabel("Bugs")).toBe("「Bugs」の操作");
});

test("tells which filter was deleted", () => {
  expect(filterDeletedMessage("Bugs")).toEqual({
    quoted: "Bugs",
    after: "を削除しました",
  });
});

test.each([
  [
    { ok: false, reason: "invalid", errors: [] },
    "同じ名前のフィルターがあるため戻せません。",
  ],
  [
    { ok: false, reason: "server" },
    "元に戻せませんでした。もう一度試してください。",
  ],
] as const)("tells why a filter was not brought back (%o)", (failure, text) => {
  expect(filterRestoreFailureText(failure)).toBe(text);
});
