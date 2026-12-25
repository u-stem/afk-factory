import { describe, expect, test } from "bun:test";

import { DESIGN_LIMITS } from "@/server/domain/design";
import { STAGE_PARTS } from "@/server/domain/flow-pattern";
import {
  byDocument,
  DOCUMENT_LIMITS,
  documentApproved,
  documentCap,
  GATE_DOCUMENT_NAMES,
  GATE_DOCUMENTS,
  GATE_REDO_LIMITS,
  limitsWhileWriting,
  mayRedo,
  redosSince,
  validateRedoNote,
} from "@/server/domain/gate-document";
import { REQUIREMENTS_LIMITS } from "@/server/domain/requirements";

describe("byDocument", () => {
  test.each(GATE_DOCUMENT_NAMES)("calls only the case of %s", (document) => {
    const called: string[] = [];

    byDocument(document, {
      requirements: () => called.push("requirements"),
      design: () => called.push("design"),
    });

    expect(called).toEqual([document]);
  });

  test("returns what the case returns", () => {
    expect(
      byDocument("design", { requirements: () => 1, design: () => "two" }),
    ).toBe("two");
  });
});

describe("documentCap", () => {
  const PLENTY = { budgetUsd: 100, timeMs: 100 * 60_000 };
  const NONE = { costUsd: 0, activeMs: 0 };

  test("gives the cap of the document when the run has plenty left", () => {
    expect(documentCap(DESIGN_LIMITS, { spent: NONE, left: PLENTY })).toEqual({
      kind: "cap",
      budgetUsd: DESIGN_LIMITS.capUsd,
      timeMs: DESIGN_LIMITS.capMs,
    });
  });

  test("narrows the money to what is left after the reserve", () => {
    const left = { ...PLENTY, budgetUsd: DESIGN_LIMITS.reserveUsd + 0.75 };

    expect(documentCap(DESIGN_LIMITS, { spent: NONE, left })).toMatchObject({
      kind: "cap",
      budgetUsd: 0.75,
    });
  });

  test("narrows the time to what is left after the reserve", () => {
    const left = { ...PLENTY, timeMs: DESIGN_LIMITS.reserveMs + 60_000 };

    expect(documentCap(DESIGN_LIMITS, { spent: NONE, left })).toMatchObject({
      kind: "cap",
      timeMs: 60_000,
    });
  });

  test("counts what an earlier start of the document already spent", () => {
    const spent = { costUsd: 1.5, activeMs: 4 * 60_000 };

    expect(documentCap(DESIGN_LIMITS, { spent, left: PLENTY })).toEqual({
      kind: "cap",
      budgetUsd: DESIGN_LIMITS.capUsd,
      timeMs: DESIGN_LIMITS.capMs,
    });
  });

  test("is short of money when the run keeps no more than the reserve", () => {
    const left = { ...PLENTY, budgetUsd: DESIGN_LIMITS.reserveUsd };

    expect(documentCap(DESIGN_LIMITS, { spent: NONE, left })).toEqual({
      kind: "short",
      limit: "budget",
      owner: "run",
    });
  });

  test("is short of money when the cap of the document is used up", () => {
    const spent = { costUsd: DESIGN_LIMITS.capUsd, activeMs: 0 };

    expect(documentCap(DESIGN_LIMITS, { spent, left: PLENTY })).toEqual({
      kind: "short",
      limit: "budget",
      owner: "stage",
    });
  });

  test("is short of time when the run keeps no more than the reserve", () => {
    const left = { ...PLENTY, timeMs: DESIGN_LIMITS.reserveMs };

    expect(documentCap(DESIGN_LIMITS, { spent: NONE, left })).toEqual({
      kind: "short",
      limit: "time",
      owner: "run",
    });
  });

  test("is short of time when the cap of the document is used up", () => {
    const spent = { costUsd: 0, activeMs: DESIGN_LIMITS.capMs };

    expect(documentCap(DESIGN_LIMITS, { spent, left: PLENTY })).toEqual({
      kind: "short",
      limit: "time",
      owner: "stage",
    });
  });
});

describe("limitsWhileWriting", () => {
  test.each(GATE_DOCUMENT_NAMES)(
    "keeps the reserve of the %s alone when no document follows",
    (document) => {
      expect(
        limitsWhileWriting(document, [], DOCUMENT_LIMITS[document]),
      ).toEqual(DOCUMENT_LIMITS[document]);
    },
  );

  test("adds the reserve of a document that follows", () => {
    expect(
      limitsWhileWriting("requirements", ["design"], REQUIREMENTS_LIMITS),
    ).toEqual({
      ...REQUIREMENTS_LIMITS,
      reserveUsd: REQUIREMENTS_LIMITS.reserveUsd + DESIGN_LIMITS.reserveUsd,
      reserveMs: REQUIREMENTS_LIMITS.reserveMs + DESIGN_LIMITS.reserveMs,
    });
  });

  test("keeps the cap of the document itself when a document follows", () => {
    const limits = limitsWhileWriting(
      "requirements",
      ["design"],
      REQUIREMENTS_LIMITS,
    );

    expect([limits.capUsd, limits.capMs]).toEqual([
      REQUIREMENTS_LIMITS.capUsd,
      REQUIREMENTS_LIMITS.capMs,
    ]);
  });
});

describe("limitsWhileWriting with a changed cap", () => {
  test("uses the cap that was set and keeps the reserves", () => {
    const own = { capUsd: 9, capMs: 9 * 60_000 };

    expect(limitsWhileWriting("requirements", ["design"], own)).toEqual({
      ...own,
      reserveUsd: REQUIREMENTS_LIMITS.reserveUsd + DESIGN_LIMITS.reserveUsd,
      reserveMs: REQUIREMENTS_LIMITS.reserveMs + DESIGN_LIMITS.reserveMs,
    });
  });
});

describe("documentApproved", () => {
  test("is true when the approved digest is the digest of the document", () => {
    expect(documentApproved({ digest: "abc", approvedDigest: "abc" })).toBe(
      true,
    );
  });

  test("is false when nobody approved the document", () => {
    expect(documentApproved({ digest: "abc", approvedDigest: null })).toBe(
      false,
    );
  });

  test("is false when the approval was for another text of the document", () => {
    expect(documentApproved({ digest: "abc", approvedDigest: "abd" })).toBe(
      false,
    );
  });
});

describe("validateRedoNote", () => {
  test("keeps a note without the spaces around it", () => {
    expect(validateRedoNote("  keep the API as it is\n")).toEqual({
      ok: true,
      value: "keep the API as it is",
    });
  });

  test.each([
    ["an empty note", ""],
    ["a note of spaces only", " \n\t "],
    ["a note of a zero-width space", "\u200B"],
    ["a note of joiners and a byte order mark", "\u200D\u200C\uFEFF"],
    ["a note of a direction override", "\u202E\u2066"],
    ["a note of tag characters", "\u{E0041}\u{E0042}"],
    ["a note of variation selectors", "\uFE0F\u{E0100}"],
    ["a note of filler characters", "\u3164\u2800\u034F"],
    ["a note of control characters", "\u0000\u0007\u001B\u0085"],
    ["a note of invisible characters and spaces", " \u200B\n\u202E\t\u3164 "],
  ])("rejects %s", (_case, note) => {
    expect(validateRedoNote(note)).toEqual({
      ok: false,
      errors: [{ field: "note", code: "required" }],
    });
  });

  test("accepts a note of exactly the limit", () => {
    const note = "a".repeat(GATE_REDO_LIMITS.noteMaxLength);

    expect(validateRedoNote(note)).toEqual({ ok: true, value: note });
  });

  test("rejects a note over the limit", () => {
    const note = "a".repeat(GATE_REDO_LIMITS.noteMaxLength + 1);

    expect(validateRedoNote(note)).toEqual({
      ok: false,
      errors: [
        {
          field: "note",
          code: "too_long",
          max: GATE_REDO_LIMITS.noteMaxLength,
        },
      ],
    });
  });

  test("keeps the invisible characters inside a note that says something", () => {
    expect(validateRedoNote("\u200Bkeep\u200D the API")).toEqual({
      ok: true,
      value: "\u200Bkeep\u200D the API",
    });
  });

  test("counts a joined emoji as one character", () => {
    const note = "👨‍👩‍👧".repeat(GATE_REDO_LIMITS.noteMaxLength);

    expect(validateRedoNote(note)).toEqual({ ok: true, value: note });
  });
});

describe("mayRedo", () => {
  test("allows a redo while fewer than the limit are done", () => {
    expect(mayRedo(GATE_REDO_LIMITS.limit - 1, GATE_REDO_LIMITS.limit)).toBe(
      true,
    );
  });

  test("refuses a redo once the limit is reached", () => {
    expect(mayRedo(GATE_REDO_LIMITS.limit, GATE_REDO_LIMITS.limit)).toBe(false);
  });
});

describe("redosSince", () => {
  const BEFORE = { attempt: 2 };
  const SAME = { attempt: 3 };
  const AFTER = { attempt: 4 };

  test("gives all the redos when there is no attempt", () => {
    expect(redosSince([BEFORE, AFTER], undefined)).toEqual([BEFORE, AFTER]);
  });

  test("drops the redos added by a run before the attempt", () => {
    expect(redosSince([BEFORE, AFTER], 3)).toEqual([AFTER]);
  });

  test("keeps the redos added by the run of the same attempt", () => {
    expect(redosSince([SAME], 3)).toEqual([SAME]);
  });

  test("does not look at the time the redos were asked", () => {
    // 時計が戻って、あとの実行の頼んだ時刻が、前の実行より早い。
    const first = {
      attempt: 2,
      createdAt: new Date("2026-12-06T10:00:00.000Z"),
    };
    const second = {
      attempt: 4,
      createdAt: new Date("2026-12-06T09:00:00.000Z"),
    };

    expect(redosSince([first, second], 3)).toEqual([second]);
  });
});

describe("the table of the documents", () => {
  test("gives the limits of each document", () => {
    expect(DOCUMENT_LIMITS).toEqual({
      requirements: REQUIREMENTS_LIMITS,
      design: DESIGN_LIMITS,
    });
  });

  test.each(GATE_DOCUMENT_NAMES)(
    "uses the phase of the stage part that is named %s",
    (document) => {
      expect(STAGE_PARTS[document].phases).toEqual([
        GATE_DOCUMENTS[document].phase,
      ]);
    },
  );

  test("names every document of the table", () => {
    const names: readonly string[] = GATE_DOCUMENT_NAMES;

    expect([...names].sort()).toEqual(Object.keys(GATE_DOCUMENTS).sort());
  });
});
