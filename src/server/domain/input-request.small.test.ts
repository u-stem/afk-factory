import { describe, expect, test } from "bun:test";

import type { BriefKind } from "@/server/domain/input-brief";
import {
  INPUT_REQUEST_LIMITS,
  inputOutcome,
  inputState,
  isUntouchedWork,
  judgeComplete,
  judgeContinue,
  stopKindOf,
  toAgentMessage,
  validateInputNote,
  wasUntouchedAtStop,
} from "@/server/domain/input-request";
import { DESCRIPTION_MAX_LENGTH } from "@/server/domain/work-item";

describe("validateInputNote", () => {
  test("keeps a note without the spaces around it", () => {
    expect(validateInputNote("  use the second option\n")).toEqual({
      ok: true,
      value: "use the second option",
    });
  });

  test.each([
    ["an empty note", ""],
    ["a note of spaces only", " \n\t "],
  ])("gives null for %s", (_case, note) => {
    expect(validateInputNote(note)).toEqual({ ok: true, value: null });
  });

  test("accepts a note of exactly the limit", () => {
    const note = "a".repeat(DESCRIPTION_MAX_LENGTH);

    expect(validateInputNote(note)).toEqual({ ok: true, value: note });
  });

  test("rejects a note over the limit", () => {
    const note = "a".repeat(DESCRIPTION_MAX_LENGTH + 1);

    expect(validateInputNote(note)).toEqual({
      ok: false,
      errors: [
        { field: "note", code: "too_long", max: DESCRIPTION_MAX_LENGTH },
      ],
    });
  });

  test("counts a joined emoji as one character", () => {
    const note = "👨‍👩‍👧".repeat(DESCRIPTION_MAX_LENGTH);

    expect(validateInputNote(note)).toEqual({ ok: true, value: note });
  });

  test("counts the limit after the spaces around the note are removed", () => {
    const note = ` ${"a".repeat(DESCRIPTION_MAX_LENGTH)} `;

    expect(validateInputNote(note)).toEqual({
      ok: true,
      value: "a".repeat(DESCRIPTION_MAX_LENGTH),
    });
  });
});

describe("toAgentMessage", () => {
  test("keeps a short message as it is", () => {
    expect(toAgentMessage("Which option do you prefer?")).toEqual({
      text: "Which option do you prefer?",
      truncated: false,
    });
  });

  test("removes the control characters but keeps the line breaks", () => {
    expect(toAgentMessage("one\u001b[31m\r\ntwo\u202e")).toEqual({
      text: "one[31m\ntwo",
      truncated: false,
    });
  });

  test("keeps the end of a long message, where the question is", () => {
    const text = `${"a".repeat(INPUT_REQUEST_LIMITS.message)}Which one?`;

    expect(toAgentMessage(text)?.text.endsWith("Which one?")).toBe(true);
  });

  test("cuts a long message to the limit", () => {
    const text = "a".repeat(INPUT_REQUEST_LIMITS.message + 1);

    expect(toAgentMessage(text)?.text).toHaveLength(
      INPUT_REQUEST_LIMITS.message,
    );
  });

  test("tells that a long message was cut", () => {
    const text = "a".repeat(INPUT_REQUEST_LIMITS.message + 1);

    expect(toAgentMessage(text)?.truncated).toBe(true);
  });

  test("tells that a message of exactly the limit was not cut", () => {
    const text = "a".repeat(INPUT_REQUEST_LIMITS.message);

    expect(toAgentMessage(text)?.truncated).toBe(false);
  });

  test.each([
    ["an empty message", ""],
    ["a message of spaces only", " \n "],
    ["a message of control characters only", "\u001b\u202e"],
  ])("gives null for %s", (_case, text) => {
    expect(toAgentMessage(text)).toBeNull();
  });
});

describe("judgeContinue", () => {
  const OPEN = { id: "input-1", answeredAt: null };

  test("lets a person continue the open stop that the screen showed", () => {
    expect(
      judgeContinue({
        status: "awaiting_input",
        requestId: "input-1",
        open: OPEN,
      }),
    ).toBe("ok");
  });

  test.each([
    ["todo"],
    ["running"],
    ["failed"],
    ["canceled"],
    ["in_review"],
  ] as const)("refuses an item that does not wait for input (%s)", (status) => {
    expect(judgeContinue({ status, requestId: "input-1", open: OPEN })).toBe(
      "not_continuable",
    );
  });

  test("refuses an item that has no open stop", () => {
    expect(
      judgeContinue({
        status: "awaiting_input",
        requestId: "input-1",
        open: undefined,
      }),
    ).toBe("not_continuable");
  });

  test("refuses a stop that was already answered", () => {
    expect(
      judgeContinue({
        status: "awaiting_input",
        requestId: "input-1",
        open: { id: "input-1", answeredAt: new Date(0) },
      }),
    ).toBe("not_continuable");
  });

  test("tells that the stop the screen showed is not the open one any more", () => {
    expect(
      judgeContinue({
        status: "awaiting_input",
        requestId: "input-0",
        open: OPEN,
      }),
    ).toBe("input_request_changed");
  });

  test("prefers the changed stop to the answered one", () => {
    expect(
      judgeContinue({
        status: "awaiting_input",
        requestId: "input-0",
        open: { id: "input-1", answeredAt: new Date(0) },
      }),
    ).toBe("input_request_changed");
  });

  test("refuses an item that does not wait for input even when the stop changed", () => {
    expect(
      judgeContinue({
        status: "running",
        requestId: "input-0",
        open: OPEN,
      }),
    ).toBe("not_continuable");
  });
});

describe("inputState", () => {
  test("is unanswered until a person continues", () => {
    expect(inputState({ answeredAt: null })).toBe("unanswered");
  });

  test("is queued after a person continued and before the run starts", () => {
    expect(inputState({ answeredAt: new Date(0) })).toBe("queued");
  });
});

describe("inputOutcome", () => {
  const OPEN = { answeredAt: null, continuationRunId: null, closedAt: null };

  test("is unanswered for a stop that waits for a person", () => {
    expect(inputOutcome(OPEN)).toBe("unanswered");
  });

  test("is queued for a stop that a person answered", () => {
    expect(inputOutcome({ ...OPEN, answeredAt: new Date(0) })).toBe("queued");
  });

  test("is continued for a stop that a run continued", () => {
    expect(
      inputOutcome({
        answeredAt: new Date(0),
        continuationRunId: "run-2",
        closedAt: null,
      }),
    ).toBe("continued");
  });

  test("is closed for a stop that a retry closed", () => {
    expect(inputOutcome({ ...OPEN, closedAt: new Date(0) })).toBe("closed");
  });

  test("is closed for a stop that a person answered before the retry closed it", () => {
    expect(
      inputOutcome({
        answeredAt: new Date(0),
        continuationRunId: null,
        closedAt: new Date(1),
      }),
    ).toBe("closed");
  });
});

describe("judgeComplete", () => {
  const OPEN = { id: "input-1", answeredAt: null };

  test("lets a person complete the open stop that the screen showed", () => {
    expect(
      judgeComplete({
        status: "awaiting_input",
        requestId: "input-1",
        open: OPEN,
      }),
    ).toBe("ok");
  });

  test.each([
    ["an item that does not wait for input", "running", OPEN],
    ["an item that has no open stop", "awaiting_input", undefined],
    [
      "a stop that was already answered",
      "awaiting_input",
      { id: "input-1", answeredAt: new Date(0) },
    ],
  ] as const)("refuses %s", (_case, status, open) => {
    expect(judgeComplete({ status, requestId: "input-1", open })).toBe(
      "not_completable",
    );
  });

  test("tells that the stop the screen showed is not the open one any more", () => {
    expect(
      judgeComplete({
        status: "awaiting_input",
        requestId: "input-0",
        open: OPEN,
      }),
    ).toBe("input_request_changed");
  });
});

describe("isUntouchedWork", () => {
  const START = "a".repeat(40);
  const UNTOUCHED = {
    currentBranch: "feature/afk-1",
    branch: "feature/afk-1",
    head: START,
    startSha: START,
    clean: true,
  };

  test("accepts a branch that stays at the start commit with no change", () => {
    expect(isUntouchedWork(UNTOUCHED)).toBe(true);
  });

  test.each([
    ["a branch that moved from the start commit", { head: "b".repeat(40) }],
    ["a work tree with a change that is not committed", { clean: false }],
    ["a branch that is gone", { head: undefined }],
    ["a HEAD that left the branch", { currentBranch: null }],
    ["a HEAD that is on another branch", { currentBranch: "scratch" }],
  ])("refuses %s", (_case, change) => {
    expect(isUntouchedWork({ ...UNTOUCHED, ...change })).toBe(false);
  });
});

describe("stopKindOf", () => {
  const START = "a".repeat(40);
  const UNTOUCHED = { headSha: START, uncommitted: { paths: [], omitted: 0 } };
  const briefOf = (kind: BriefKind) => ({
    kind,
    headline: "止まった",
    facts: [],
    questions: [],
  });

  test.each(["decide", "settled", "stuck"] as const)(
    "keeps what the brief says of a stop without a commit that left the work untouched: %s",
    (kind) => {
      expect(
        stopKindOf(
          {
            brief: briefOf(kind),
            failureKind: "no_commits",
            facts: UNTOUCHED,
          },
          START,
        ),
      ).toBe(kind);
    },
  );

  test.each([
    ["reached a limit", "budget_exceeded", UNTOUCHED],
    [
      "left a change",
      "no_commits",
      { ...UNTOUCHED, uncommitted: { paths: ["a.ts"], omitted: 0 } },
    ],
    ["has facts that could not be read", "no_commits", null],
  ] as const)(
    "does not call the work done when the stop %s",
    (_case, failureKind, facts) => {
      expect(
        stopKindOf({ brief: briefOf("settled"), failureKind, facts }, START),
      ).toBe("stuck");
    },
  );

  test("knows no kind without a brief", () => {
    expect(
      stopKindOf(
        { brief: null, failureKind: "no_commits", facts: UNTOUCHED },
        START,
      ),
    ).toBeNull();
  });
});

describe("wasUntouchedAtStop", () => {
  const START = "a".repeat(40);
  const NONE = { paths: [], omitted: 0 };

  test("accepts facts of a branch at the start commit with no change", () => {
    expect(
      wasUntouchedAtStop({ headSha: START, uncommitted: NONE }, START),
    ).toBe(true);
  });

  test.each([
    ["facts that could not be read", null, START],
    [
      "a start commit that is not decided",
      { headSha: START, uncommitted: NONE },
      null,
    ],
    [
      "a head that could not be read",
      { headSha: null, uncommitted: NONE },
      START,
    ],
    [
      "a head that moved",
      { headSha: "b".repeat(40), uncommitted: NONE },
      START,
    ],
    [
      "uncommitted changes that could not be read",
      { headSha: START, uncommitted: null },
      START,
    ],
    [
      "an uncommitted path",
      { headSha: START, uncommitted: { paths: ["a.ts"], omitted: 0 } },
      START,
    ],
    [
      "uncommitted paths that were omitted",
      { headSha: START, uncommitted: { paths: [], omitted: 3 } },
      START,
    ],
  ] as const)("refuses %s", (_case, facts, startSha) => {
    expect(wasUntouchedAtStop(facts, startSha)).toBe(false);
  });
});
