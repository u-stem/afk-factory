import { describe, expect, test } from "bun:test";

import {
  isBlankRedoNote,
  mockupRedoFailureErrors,
  REDO_NOT_FOUND_MESSAGE,
  redoFailureErrors,
  reloadsAfterRedoFailure,
} from "@/client/features/work-items/lib/gate-redo-form";
import { connectionFailureMessage } from "@/client/lib/form-errors";
import {
  GATE_DOCUMENT_NAMES,
  GATE_DOCUMENT_TEXTS,
  REDO_FROM_REQUIREMENTS_TEXTS,
} from "@/shared/gate-document-text";
import { MOCKUP_REDO_TEXTS } from "@/shared/mockup-revision-text";

describe("isBlankRedoNote", () => {
  test.each([
    ["nothing", "", true],
    ["spaces and line breaks", " \n\t ", true],
    ["a word", " 直す ", false],
  ] as const)("tells %s", (_case, note, expected) => {
    expect(isBlankRedoNote(note)).toBe(expected);
  });
});

describe.each(GATE_DOCUMENT_NAMES)(
  "redoFailureErrors for the %s",
  (document) => {
    const texts = GATE_DOCUMENT_TEXTS[document];
    const own = { document, gate: document } as const;
    test("puts the error of the note under the field", () => {
      const errors = redoFailureErrors(own, {
        ok: false,
        reason: "invalid",
        errors: [{ field: "note", code: "required" }],
      });

      expect(errors.fields.note).toBe("入力してください。");
    });

    test("tells the limit that the server returned", () => {
      const errors = redoFailureErrors(own, {
        ok: false,
        reason: "invalid",
        errors: [{ field: "note", code: "too_long", max: 2000 }],
      });

      expect(errors.fields.note).toBe("2000文字以内で入力してください。");
    });

    test("tells that the answers count too when they go along", () => {
      const errors = redoFailureErrors(
        own,
        {
          ok: false,
          reason: "invalid",
          errors: [{ field: "note", code: "too_long", max: 2000 }],
        },
        true,
      );

      expect(errors.fields.note).toBe(
        "一緒に伝える答えと合わせて、2000文字以内で入力してください。",
      );
    });

    test("tells another error as it is when answers go along", () => {
      const errors = redoFailureErrors(
        own,
        {
          ok: false,
          reason: "invalid",
          errors: [{ field: "note", code: "required" }],
        },
        true,
      );

      expect(errors.fields.note).toBe("入力してください。");
    });

    test("puts an error of no field in the form", () => {
      const errors = redoFailureErrors(own, {
        ok: false,
        reason: "invalid",
        errors: [{ field: "", code: "invalid_type" }],
      });

      expect(errors.form).toBe("入力の形式が正しくありません。");
    });

    test("tells that the design cannot be redone any more", () => {
      expect(redoFailureErrors(own, { ok: false, reason: "stale" }).form).toBe(
        texts.redoStale,
      );
    });

    test("tells that the worktree is gone", () => {
      expect(
        redoFailureErrors(own, { ok: false, reason: "worktree_missing" }).form,
      ).toBe(texts.redoWorktreeMissing);
    });

    test("tells that the limits are too low for another design", () => {
      expect(
        redoFailureErrors(own, { ok: false, reason: "unaffordable" }).form,
      ).toBe(texts.redoUnaffordable);
    });

    test("tells that the item is gone", () => {
      expect(
        redoFailureErrors(own, { ok: false, reason: "not_found" }).form,
      ).toBe(REDO_NOT_FOUND_MESSAGE);
    });

    test.each(["network", "server"] as const)(
      "tells a failure of the connection (%s)",
      (reason) => {
        expect(redoFailureErrors(own, { ok: false, reason }).form).toBe(
          connectionFailureMessage(reason),
        );
      },
    );
  },
);

describe("redoFailureErrors for the requirements asked at the gate of the design", () => {
  const target = { document: "requirements", gate: "design" } as const;

  test("tells that the limits are too low for the requirements and the design", () => {
    expect(
      redoFailureErrors(target, { ok: false, reason: "unaffordable" }).form,
    ).toBe(REDO_FROM_REQUIREMENTS_TEXTS.unaffordable);
  });

  test("tells that the redo is not possible any more in words that fit the design on the screen", () => {
    expect(redoFailureErrors(target, { ok: false, reason: "stale" }).form).toBe(
      REDO_FROM_REQUIREMENTS_TEXTS.stale,
    );
  });

  test("tells that the worktree is gone for the requirements and the design", () => {
    expect(
      redoFailureErrors(target, { ok: false, reason: "worktree_missing" }).form,
    ).toBe(REDO_FROM_REQUIREMENTS_TEXTS.worktreeMissing);
  });
});

describe("mockupRedoFailureErrors", () => {
  test.each([
    ["stale", MOCKUP_REDO_TEXTS.stale],
    ["worktree_missing", MOCKUP_REDO_TEXTS.worktreeMissing],
    ["unaffordable", MOCKUP_REDO_TEXTS.unaffordable],
    ["not_found", REDO_NOT_FOUND_MESSAGE],
  ] as const)("tells in the words of the mockup (%s)", (reason, text) => {
    expect(mockupRedoFailureErrors({ ok: false, reason }).form).toBe(text);
  });

  test("puts the error of the note under the field", () => {
    const errors = mockupRedoFailureErrors({
      ok: false,
      reason: "invalid",
      errors: [{ field: "note", code: "required" }],
    });

    expect(errors.fields.note).toBe("入力してください。");
  });
});

describe("reloadsAfterRedoFailure", () => {
  test.each([
    ["stale", true],
    ["not_found", true],
    ["worktree_missing", false],
    ["unaffordable", false],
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
