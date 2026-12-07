import { describe, expect, test } from "bun:test";

import type { WorkItemSummary } from "@/cli/client";
import { NOW, summary, TIME_ZONE } from "@/cli/fakes.test-support";
import { formatMinutes } from "@/cli/lib/duration";
import { pauseText, phaseText, rowNote, stallReason } from "@/cli/render/notes";
import { rowNoteOf } from "@/client/features/work-items/lib/run-labels";

const ENV = { now: NOW, timeZone: TIME_ZONE };

// 画面の関数は、この端末の時間帯で書く。突き合わせる側も、同じ時間帯にする。
const SYSTEM_ENV = { now: NOW, timeZone: undefined };

type RunSummary = NonNullable<WorkItemSummary["run"]>;

function runSummary(overrides: Partial<RunSummary> = {}): RunSummary {
  return {
    phase: "implementing",
    fixCount: 0,
    result: "running",
    failureKind: null,
    startedAt: "2026-12-07T03:00:00.000Z",
    prNumber: null,
    prUrl: null,
    pauseReason: null,
    resumeRequested: false,
    activeMs: 8 * 60_000,
    pausedMs: 0,
    resumesAt: null,
    ...overrides,
  };
}

// 画面の一覧の行の2行目を、文にしたもの。
function clientNote(item: WorkItemSummary): string | undefined {
  const note = rowNoteOf(item, undefined, NOW.getTime());
  if (note === undefined) return undefined;
  if (note.kind === "progress") {
    return `${note.phase} · ${formatMinutes(NOW.getTime() - note.activeSinceMs)}`;
  }
  return note.text;
}

const ITEMS: readonly (readonly [string, WorkItemSummary])[] = [
  ["running", summary({ status: "running", run: runSummary() })],
  [
    "running in the fix phase",
    summary({
      status: "running",
      run: runSummary({ phase: "fixing", fixCount: 2, pausedMs: 60_000 }),
    }),
  ],
  ["running without a run", summary({ status: "running" })],
  [
    "in review",
    summary({
      status: "in_review",
      run: runSummary({
        result: "succeeded",
        prNumber: 12,
        prUrl: "https://github.com/acme/web/pull/12",
      }),
    }),
  ],
  [
    "in review without a pull request",
    summary({ status: "in_review", run: runSummary() }),
  ],
  ["in review without a run", summary({ status: "in_review" })],
  [
    "failed",
    summary({
      status: "failed",
      run: runSummary({ result: "failed", failureKind: "checks_failed" }),
    }),
  ],
  [
    "failed without a reason",
    summary({ status: "failed", run: runSummary({ result: "failed" }) }),
  ],
  ["failed without a run", summary({ status: "failed" })],
  ["todo blocked", summary({ status: "todo", startBlocker: "no_product" })],
  ["todo", summary({ status: "todo" })],
  ["on hold", summary({ status: "on_hold" })],
  ["done", summary({ status: "done" })],
  ["canceled", summary({ status: "canceled" })],
  [
    "paused by the user",
    summary({
      status: "paused",
      run: runSummary({ result: "paused", pauseReason: "user" }),
    }),
  ],
  [
    "paused by the user, resume asked",
    summary({
      status: "paused",
      run: runSummary({
        result: "paused",
        pauseReason: "user",
        resumeRequested: true,
      }),
    }),
  ],
  [
    "paused because the factory stopped",
    summary({
      status: "paused",
      run: runSummary({ result: "paused", pauseReason: "factory_stopped" }),
    }),
  ],
  [
    "paused by a usage limit with a release time",
    summary({
      status: "paused",
      run: runSummary({
        result: "paused",
        pauseReason: "usage_limit",
        resumesAt: "2026-12-07T05:05:00.000Z",
      }),
    }),
  ],
  [
    "paused by a CI check",
    summary({
      status: "paused",
      run: runSummary({ result: "paused", pauseReason: "ci_files_changed" }),
    }),
  ],
  [
    "paused with a start blocker",
    summary({
      status: "paused",
      startBlocker: "no_push",
      run: runSummary({ result: "paused", pauseReason: "user" }),
    }),
  ],
  [
    "paused without a pause reason",
    summary({
      status: "paused",
      run: runSummary({ result: "paused" }),
    }),
  ],
  ["paused without a run", summary({ status: "paused" })],
];

// 画面の一覧の行と、同じ文を添える。
describe("rowNote", () => {
  test.each(ITEMS)("adds the sentence of the screen (%s)", (_case, item) => {
    expect(rowNote(item, SYSTEM_ENV)).toBe(clientNote(item));
  });
});

describe("stallReason", () => {
  test("tells why a failed item stopped", () => {
    const item = summary({
      status: "failed",
      run: runSummary({ result: "failed", failureKind: "time_exceeded" }),
    });

    expect(stallReason(item, ENV)).toBe("時間の上限に達しました");
  });
});

describe("stallReason for a status that does not stall", () => {
  test.each(["running", "in_review"] as const)(
    "gives no sentence for %s",
    (status) => {
      expect(stallReason(summary({ status }), ENV)).toBeUndefined();
    },
  );
});

describe("pauseText", () => {
  test("says the release time of a usage limit", () => {
    const run = runSummary({
      pauseReason: "usage_limit",
      resumesAt: "2026-12-07T05:05:00.000Z",
    });

    expect(pauseText(run, ENV)).toBe("利用の上限に達しました · 14:05 に解除");
  });
});

describe("phaseText", () => {
  test("adds the number of fixes to the fix phase", () => {
    expect(phaseText({ phase: "fixing", fixCount: 1 })).toBe("直し 1");
  });

  test("names the other phases", () => {
    expect(phaseText({ phase: "verifying", fixCount: 0 })).toBe("検証");
  });
});
