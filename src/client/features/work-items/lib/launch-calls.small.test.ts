import { describe, expect, test } from "bun:test";

import type { WorkLogEntry } from "@/client/features/work-items/api/work-items-api";
import { launchCallsViewOf } from "@/client/features/work-items/lib/launch-calls";

type Calls = NonNullable<Extract<WorkLogEntry, { kind: "launch" }>["calls"]>;

function calls(overrides: Partial<Calls> = {}): Calls {
  return {
    requests: 3,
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
    expect(launchCallsViewOf(null)).toEqual({ costText: null, notes: [] });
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
          text: "モデルの呼び出しが 2 回失敗（rate_limit_error）",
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
      ).toBe(
        "モデルの呼び出しが 3 回失敗（rate_limit_error、overloaded_error）",
      );
    });

    test("names a type once when it fails with several status codes", () => {
      expect(
        notesOf({
          failures: [
            { errorType: "api_error", statusCode: 500, count: 1 },
            { errorType: "api_error", statusCode: 503, count: 1 },
          ],
        })[0]?.text,
      ).toBe("モデルの呼び出しが 2 回失敗（api_error）");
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
        "モデルの呼び出しが 6 回失敗（rate_limit_error、overloaded_error ほか）",
      );
    });

    test("leaves the types out when none is known", () => {
      expect(
        notesOf({
          failures: [{ errorType: null, statusCode: null, count: 1 }],
        })[0]?.text,
      ).toBe("モデルの呼び出しが 1 回失敗");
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
