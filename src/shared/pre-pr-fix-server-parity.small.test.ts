import { describe, expect, test } from "bun:test";

import {
  decisionsOf,
  type FinishedPrePrReviewFix,
  fixSection,
  PRE_PR_FIX_STOP_REASONS,
  type PrePrFindingDecision,
  stopReasonText,
} from "@/server/domain/pre-pr-review-fix";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import {
  prePrFindingFixes,
  prePrFixCountText,
  type PrePrReviewView,
} from "@/shared/pre-pr-review-text";

// サーバーは `shared` を import できないので、画面と `afktory show` の文は、PR の本文の文の写しである。
// 理由の文と件数の句が、PR の本文と食い違わないことを、ここで確かめる(テストはどの層も import できる)。

type SharedFix = NonNullable<PrePrReviewView["fix"]>;

const HEAD = "b".repeat(40);

function sharedFixOf(
  findings: SharedFix["findings"],
  reason: SharedFix["reason"] = null,
): SharedFix {
  return {
    outcome: reason === null ? "fixed" : "not_fixed",
    reason,
    fixedHeadSha: null,
    findings,
    costUsd: 0,
    activeMs: 0,
  };
}

function serverFixOf(
  findings: readonly PrePrFindingDecision[],
): FinishedPrePrReviewFix {
  return {
    runId: "run-1",
    headSha: HEAD,
    createdAt: new Date("2026-12-20T09:00:00.000Z"),
    state: "finished",
    outcome: "fixed",
    reason: null,
    fixedHeadSha: "e".repeat(40),
    findings,
    costUsd: 0,
    activeMs: 0,
  };
}

function reportOf(count: number): ReviewReport {
  return {
    outcome: "reviewed",
    stopReason: null,
    summary: "s",
    findings: Array.from({ length: count }, () => ({
      path: "src/a.ts",
      line: 1,
      label: "imo" as const,
      depth: null,
      aspect: null,
      title: "t",
      body: "",
      checked: [],
    })),
    unverified: [],
    checked: [],
    ciFailed: false,
    aspects: null,
    headSha: HEAD,
    mode: "read_only",
    executed: false,
    ranPrCode: null,
    previous: null,
    unstructured: false,
    truncated: false,
  };
}

describe("the reason of a fix that left nothing", () => {
  test.each(PRE_PR_FIX_STOP_REASONS)(
    "says %s in the same words on the screen as in the pull request",
    (reason) => {
      expect(
        prePrFindingFixes(
          sharedFixOf([{ status: "unfixed", reply: null }], reason),
        ),
      ).toEqual([{ status: "unfixed", reply: stopReasonText(reason) }]);
    },
  );
});

describe("the counts of a fix", () => {
  const COMBINATIONS: readonly (readonly PrePrFindingDecision[])[] = [
    [{ status: "fixed", reply: "r" }],
    [{ status: "declined", reply: "r" }],
    [{ status: "answered", reply: "r" }],
    [{ status: "unfixed" }],
    [
      { status: "fixed", reply: "r" },
      { status: "declined", reply: "r" },
      { status: "answered", reply: "r" },
    ],
    [
      { status: "fixed", reply: "r" },
      { status: "fixed", reply: "r" },
    ],
    [{ status: "unfixed" }, { status: "declined", reply: "r" }],
  ];

  for (const [index, decisions] of COMBINATIONS.entries()) {
    test(`say the same on the first line of the section and on the screen (case ${index + 1})`, () => {
      const section = fixSection(
        reportOf(decisions.length),
        serverFixOf(decisions),
      );
      const shown = prePrFixCountText(
        sharedFixOf(
          decisions.map((decision) => ({
            status: decision.status,
            reply: "reply" in decision ? decision.reply : null,
          })),
        ),
      );

      expect(shown).toBe(section[1] ?? null);
    });
  }

  test("say the same for a stopped fix of every reason", () => {
    const decisions = decisionsOf(3, undefined, "budget_short");
    const section = fixSection(reportOf(3), serverFixOf(decisions));
    const shown = prePrFixCountText(
      sharedFixOf(
        decisions.map(() => ({ status: "unfixed" as const, reply: null })),
        "budget_short",
      ),
    );

    expect(shown).toBe(section[1] ?? null);
  });
});
