import { describe, expect, test } from "bun:test";

import {
  DESIGN_REDO_NOT_FOUND_MESSAGE,
  DESIGN_REDO_STALE_MESSAGE,
  DESIGN_REDO_UNAFFORDABLE_MESSAGE,
  DESIGN_REDO_WORKTREE_MISSING_MESSAGE,
  isBlankRedoNote,
  redoFailureErrors,
  reloadsAfterRedoFailure,
} from "@/client/features/work-items/lib/design-redo-form";
import { connectionFailureMessage } from "@/client/lib/form-errors";

describe("isBlankRedoNote", () => {
  test.each([
    ["nothing", "", true],
    ["spaces and line breaks", " \n\t ", true],
    ["a word", " 直す ", false],
  ] as const)("tells %s", (_case, note, expected) => {
    expect(isBlankRedoNote(note)).toBe(expected);
  });
});

describe("redoFailureErrors", () => {
  test("puts the error of the note under the field", () => {
    const errors = redoFailureErrors({
      ok: false,
      reason: "invalid",
      errors: [{ field: "note", code: "required" }],
    });

    expect(errors.fields.note).toBe("入力してください。");
  });

  test("tells the limit that the server returned", () => {
    const errors = redoFailureErrors({
      ok: false,
      reason: "invalid",
      errors: [{ field: "note", code: "too_long", max: 2000 }],
    });

    expect(errors.fields.note).toBe("2000文字以内で入力してください。");
  });

  test("puts an error of no field in the form", () => {
    const errors = redoFailureErrors({
      ok: false,
      reason: "invalid",
      errors: [{ field: "", code: "invalid_type" }],
    });

    expect(errors.form).toBe("入力の形式が正しくありません。");
  });

  test("tells that the design cannot be redone any more", () => {
    expect(redoFailureErrors({ ok: false, reason: "stale" }).form).toBe(
      DESIGN_REDO_STALE_MESSAGE,
    );
  });

  test("tells that the worktree is gone", () => {
    expect(
      redoFailureErrors({ ok: false, reason: "worktree_missing" }).form,
    ).toBe(DESIGN_REDO_WORKTREE_MISSING_MESSAGE);
  });

  test("tells that the limits are too low for another design", () => {
    expect(
      redoFailureErrors({ ok: false, reason: "design_unaffordable" }).form,
    ).toBe(DESIGN_REDO_UNAFFORDABLE_MESSAGE);
  });

  test("tells that the item is gone", () => {
    expect(redoFailureErrors({ ok: false, reason: "not_found" }).form).toBe(
      DESIGN_REDO_NOT_FOUND_MESSAGE,
    );
  });

  test.each(["network", "server"] as const)(
    "tells a failure of the connection (%s)",
    (reason) => {
      expect(redoFailureErrors({ ok: false, reason }).form).toBe(
        connectionFailureMessage(reason),
      );
    },
  );
});

describe("reloadsAfterRedoFailure", () => {
  test.each([
    ["stale", true],
    ["not_found", true],
    ["worktree_missing", false],
    ["design_unaffordable", false],
    ["network", false],
    ["server", false],
  ] as const)("tells for %s", (reason, expected) => {
    expect(reloadsAfterRedoFailure({ ok: false, reason })).toBe(expected);
  });

  test("does not reload for an invalid note", () => {
    expect(
      reloadsAfterRedoFailure({ ok: false, reason: "invalid", errors: [] }),
    ).toBe(false);
  });
});
