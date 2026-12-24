import { describe, expect, test } from "bun:test";

import { reviewPlainText } from "@/client/features/work-items/lib/review-plain-text";
import type { ReviewReport } from "@/shared/api-types";

function report(overrides: Partial<ReviewReport> = {}): ReviewReport {
  return {
    outcome: "reviewed",
    mode: "read_only",
    executed: false,
    ranPrCode: null,
    stopReason: null,
    headSha: "a".repeat(40),
    summary: "The summary.",
    findings: [],
    unverified: [],
    checked: [],
    ciFailed: false,
    aspects: null,
    previous: null,
    unstructured: false,
    truncated: false,
    ...overrides,
  };
}

describe("reviewPlainText", () => {
  test("puts what was checked at the end", () => {
    expect(
      reviewPlainText(report({ unverified: ["U"], checked: ["C", "D"] })),
    ).toBe(
      "概要\nThe summary.\n\n指摘\n指摘はありません。\n\n確かめていないこと\n- U\n\n確かめたこと\n- C\n- D",
    );
  });

  test("writes the summary and the line for no finding", () => {
    expect(reviewPlainText(report())).toBe(
      "概要\nThe summary.\n\n指摘\n指摘はありません。",
    );
  });

  test("writes what was checked for a finding under its body", () => {
    const findings: ReviewReport["findings"] = [
      {
        path: null,
        line: null,
        label: "imo",
        depth: null,
        aspect: null,
        title: "T",
        body: "B",
        checked: ["C"],
      },
    ];

    expect(reviewPlainText(report({ findings }))).toContain("T\nB\n- C");
  });

  test("writes how far a must was checked after its label", () => {
    const findings: ReviewReport["findings"] = [
      {
        path: "src/a.ts",
        line: 3,
        label: "must",
        depth: "guessed",
        aspect: null,
        title: "T",
        body: "",
        checked: [],
      },
    ];

    expect(reviewPlainText(report({ findings }))).toContain(
      "src/a.ts:3 MUST 推測\nT",
    );
  });

  test("writes a finding with its place, weight, title and body", () => {
    expect(
      reviewPlainText(
        report({
          findings: [
            {
              path: "src/a.ts",
              line: 3,
              label: "imo",
              depth: null,
              aspect: null,
              title: "Title",
              body: "  Body with `code`.  ",
              checked: [],
            },
          ],
        }),
      ),
    ).toContain("src/a.ts:3 IMO\nTitle\nBody with `code`.");
  });

  test("writes the word for the whole pull request when there is no path", () => {
    expect(
      reviewPlainText(
        report({
          findings: [
            {
              path: null,
              line: null,
              label: "nits",
              depth: null,
              aspect: null,
              title: "",
              body: "",
              checked: [],
            },
          ],
        }),
      ),
    ).toContain("PR 全体 NITS");
  });

  test("writes the reason that the review stopped before the summary", () => {
    expect(
      reviewPlainText(report({ stopReason: "No time.", executed: true })),
    ).toStartWith("止めた理由\nNo time.\n\n概要");
  });

  test("writes what was not checked as a list", () => {
    expect(reviewPlainText(report({ unverified: ["a", "b"] }))).toEndWith(
      "確かめていないこと\n- a\n- b",
    );
  });

  test("leaves out the findings of a report that has no structure", () => {
    expect(reviewPlainText(report({ unstructured: true }))).toBe(
      "概要\nThe summary.",
    );
  });
});
