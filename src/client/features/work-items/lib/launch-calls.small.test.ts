import { describe, expect, test } from "bun:test";

import type { WorkLogEntry } from "@/client/features/work-items/api/work-items-api";
import {
  launchCallsViewOf,
  sectionViewOf,
} from "@/client/features/work-items/lib/launch-calls";

type Calls = NonNullable<Extract<WorkLogEntry, { kind: "launch" }>["calls"]>;

function calls(overrides: Partial<Calls> = {}): Calls {
  return {
    requests: 3,
    models: [{ model: "claude-opus-5-6", effort: "medium" }],
    failures: [],
    costUsdMicros: 330_000,
    peakContextTokens: 50_000,
    contextWindowSize: 1_000_000,
    ...overrides,
  };
}

function notesOf(overrides: Partial<Calls>) {
  return launchCallsViewOf(calls(overrides)).notes;
}

describe("launchCallsViewOf", () => {
  test("shows nothing for a launch without calls", () => {
    expect(launchCallsViewOf(null)).toEqual({
      model: null,
      costText: null,
      notes: [],
    });
  });

  describe("the model", () => {
    test("is the one that cost the most, with its effort", () => {
      expect(launchCallsViewOf(calls()).model).toEqual({
        name: "claude-opus-5-6",
        effort: "medium",
      });
    });

    test("tells that the launch called other models too", () => {
      expect(
        launchCallsViewOf(
          calls({
            models: [
              { model: "claude-opus-5-6", effort: "medium" },
              { model: "claude-haiku-5-5", effort: null },
            ],
          }),
        ).model?.name,
      ).toBe("claude-opus-5-6 ほか");
    });

    test("does not call another effort of the same model another model", () => {
      expect(
        launchCallsViewOf(
          calls({
            models: [
              { model: "claude-opus-5-6", effort: "high" },
              { model: "claude-opus-5-6", effort: "medium" },
            ],
          }),
        ).model?.name,
      ).toBe("claude-opus-5-6");
    });

    test("is null when no call named a model", () => {
      expect(launchCallsViewOf(calls({ models: [] })).model).toBeNull();
    });
  });

  describe("the cost", () => {
    test("is written in dollars with two decimals", () => {
      expect(launchCallsViewOf(calls()).costText).toBe("$0.33");
    });

    test("is null when no request carried a cost", () => {
      expect(
        launchCallsViewOf(calls({ costUsdMicros: null })).costText,
      ).toBeNull();
    });

    test("rounds a cost under a cent as the status tab does", () => {
      expect(launchCallsViewOf(calls({ costUsdMicros: 2000 })).costText).toBe(
        "$0.00",
      );
    });
  });

  describe("the note of failed calls", () => {
    test("counts the failures and names the type", () => {
      expect(
        notesOf({
          failures: [
            { errorType: "rate_limit_error", statusCode: 429, count: 2 },
          ],
        }),
      ).toEqual([
        {
          kind: "failed_calls",
          text: "モデルの呼び出しが2回失敗（rate_limit_error）",
        },
      ]);
    });

    test("adds the counts of every group", () => {
      expect(
        notesOf({
          failures: [
            { errorType: "rate_limit_error", statusCode: 429, count: 2 },
            { errorType: "overloaded_error", statusCode: 529, count: 1 },
          ],
        })[0]?.text,
      ).toBe("モデルの呼び出しが3回失敗（rate_limit_error、overloaded_error）");
    });

    test("names a type once when it fails with several status codes", () => {
      expect(
        notesOf({
          failures: [
            { errorType: "api_error", statusCode: 500, count: 1 },
            { errorType: "api_error", statusCode: 503, count: 1 },
          ],
        })[0]?.text,
      ).toBe("モデルの呼び出しが2回失敗（api_error）");
    });

    test("names two types at most and marks the rest", () => {
      expect(
        notesOf({
          failures: [
            { errorType: "rate_limit_error", statusCode: 429, count: 3 },
            { errorType: "overloaded_error", statusCode: 529, count: 2 },
            { errorType: "timeout", statusCode: null, count: 1 },
          ],
        })[0]?.text,
      ).toBe(
        "モデルの呼び出しが6回失敗（rate_limit_error、overloaded_error ほか）",
      );
    });

    test("leaves the types out when none is known", () => {
      expect(
        notesOf({
          failures: [{ errorType: null, statusCode: null, count: 1 }],
        })[0]?.text,
      ).toBe("モデルの呼び出しが1回失敗");
    });

    test("names the two types with the largest total over their status codes", () => {
      expect(
        notesOf({
          failures: [
            { errorType: "overloaded_error", statusCode: 400, count: 4 },
            { errorType: "api_error", statusCode: 500, count: 3 },
            { errorType: "rate_limit_error", statusCode: 429, count: 2 },
            { errorType: "rate_limit_error", statusCode: 503, count: 2 },
            { errorType: "rate_limit_error", statusCode: 529, count: 2 },
          ],
        })[0]?.text,
      ).toBe(
        "モデルの呼び出しが13回失敗（rate_limit_error、overloaded_error ほか）",
      );
    });

    test("breaks a tie of the totals by the name of the type", () => {
      expect(
        notesOf({
          failures: [
            { errorType: "timeout", statusCode: null, count: 2 },
            { errorType: "api_error", statusCode: 500, count: 1 },
            { errorType: "api_error", statusCode: 503, count: 1 },
            { errorType: "connection", statusCode: null, count: 1 },
          ],
        })[0]?.text,
      ).toBe("モデルの呼び出しが5回失敗（api_error、timeout ほか）");
    });

    test("is not shown when no call failed", () => {
      expect(notesOf({ failures: [] })).toEqual([]);
    });
  });

  describe("the note of the context", () => {
    test("is shown from 80% of the window", () => {
      expect(
        notesOf({ peakContextTokens: 160_000, contextWindowSize: 200_000 }),
      ).toEqual([
        {
          kind: "context_near_limit",
          text: "コンテキストが上限の 80% に達した",
        },
      ]);
    });

    test("writes the percent without the fraction", () => {
      expect(
        notesOf({ peakContextTokens: 184_999, contextWindowSize: 200_000 })[0]
          ?.text,
      ).toBe("コンテキストが上限の 92% に達した");
    });

    test("is not shown just under 80%", () => {
      expect(
        notesOf({ peakContextTokens: 159_999, contextWindowSize: 200_000 }),
      ).toEqual([]);
    });

    test("writes 100% at most", () => {
      expect(
        notesOf({ peakContextTokens: 400_000, contextWindowSize: 200_000 })[0]
          ?.text,
      ).toBe("コンテキストが上限の 100% に達した");
    });

    test.each([
      ["no peak", { peakContextTokens: null, contextWindowSize: 200_000 }],
      ["no window", { peakContextTokens: 190_000, contextWindowSize: null }],
      ["a window of zero", { peakContextTokens: 5, contextWindowSize: 0 }],
    ])("is not shown with %s", (_case, overrides) => {
      expect(notesOf(overrides)).toEqual([]);
    });
  });

  test("puts the failed calls before the context", () => {
    expect(
      notesOf({
        failures: [{ errorType: "timeout", statusCode: null, count: 1 }],
        peakContextTokens: 190_000,
        contextWindowSize: 200_000,
      }).map((note) => note.kind),
    ).toEqual(["failed_calls", "context_near_limit"]);
  });
});

describe("sectionViewOf", () => {
  const FAILED: Calls = calls({
    failures: [{ errorType: "rate_limit_error", statusCode: 429, count: 2 }],
    peakContextTokens: 190_000,
    contextWindowSize: 200_000,
  });
  const end = (ok: boolean) =>
    ({ kind: "end", id: "9:0", at: null, ok }) as const;
  const members = (...entries: ReturnType<typeof end>[]) =>
    entries.map((entry, index) => ({ entry, index }));

  function view(overrides: {
    calls?: Calls | null;
    running?: boolean;
    last?: boolean;
    members?: ReturnType<typeof members>;
  }) {
    return sectionViewOf({
      members: members(end(true)),
      calls: FAILED,
      running: false,
      last: true,
      ...overrides,
    });
  }

  test("shows the cost, the notes and the mark of an ended launch", () => {
    const shown = view({});

    expect([shown.costText, shown.notes.length, shown.marks]).toEqual([
      "$0.33",
      2,
      ["has_error"],
    ]);
  });

  test("shows nothing of the breakdown for the running launch even when it already has calls", () => {
    const shown = view({ running: true, members: [] });

    expect([shown.costText, shown.notes, shown.marks]).toEqual([
      null,
      [],
      ["running"],
    ]);
  });

  test("shows the breakdown of a launch that is not the last of a running run", () => {
    expect(view({ running: true, last: false }).costText).toBe("$0.33");
  });

  test("shows the breakdown of the last launch of a running run once it has ended", () => {
    expect(view({ running: true, last: true }).costText).toBe("$0.33");
  });

  test("has rows when its only rows are the notes", () => {
    expect(view({}).hasRows).toBe(true);
  });

  test("has no rows when a normal end and no notes are all it has", () => {
    expect(view({ calls: null }).hasRows).toBe(false);
  });

  test("has rows when it has a visible row and no notes", () => {
    expect(
      view({
        calls: null,
        members: members(end(false)),
      }).hasRows,
    ).toBe(true);
  });
});
