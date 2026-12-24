import { describe, expect, test } from "bun:test";

import { MUST_DEPTH_KEYS } from "@/server/domain/metrics";
import {
  FINDING_DEPTH_TEXTS,
  FINDING_LABELS,
} from "@/server/domain/pull-request-review";
import { REVIEW_NOT_RUN_TEXT } from "@/server/domain/review-post";
import {
  findingLocationText,
  mustDepthRows,
  REVIEW_FINDING_DEPTH_TEXT,
  REVIEW_FINDING_LABEL_TEXT,
  REVIEW_FINDING_LABELS,
  REVIEW_REPORT_HEADINGS,
  reviewModeText,
  reviewStopReasonLabel,
  shortSha,
} from "@/shared/review-report-text";

describe("reviewModeText", () => {
  test("says that the code was run", () => {
    expect(
      reviewModeText({ mode: "executing", executed: true, ranPrCode: true }),
    ).toBe("コードを動かして確かめました。");
  });

  test("keeps the text of a report from before the answer on whether the code was run", () => {
    expect(
      reviewModeText({ mode: "executing", executed: true, ranPrCode: null }),
    ).toBe("コードを動かして確かめました。");
  });

  test("says the same as the review on GitHub when the code could be run but was not", () => {
    expect(
      reviewModeText({ mode: "executing", executed: true, ranPrCode: false }),
    ).toBe(REVIEW_NOT_RUN_TEXT);
  });

  test("says that a read-only review did not run the code", () => {
    expect(
      reviewModeText({ mode: "read_only", executed: false, ranPrCode: null }),
    ).toBe("コードは動かしていません。この PR は読むだけにしています。");
  });

  test("does not carry the reason, which the agent may have written", () => {
    expect(
      reviewModeText({ mode: "executing", executed: false, ranPrCode: null }),
    ).toBe("コードは動かしていません。");
  });
});

describe("reviewStopReasonLabel", () => {
  test("calls the reason of a run that did not begin just the reason", () => {
    expect(reviewStopReasonLabel({ executed: false })).toBe("理由");
  });

  test("calls the reason of a run that was stopped midway the reason for stopping", () => {
    expect(reviewStopReasonLabel({ executed: true })).toBe("止めた理由");
  });
});

describe("findingLocationText", () => {
  test("joins the path and the line", () => {
    expect(findingLocationText({ path: "src/a.ts", line: 12 })).toBe(
      "src/a.ts:12",
    );
  });

  test("gives only the path for a finding of the whole file", () => {
    expect(findingLocationText({ path: "src/a.ts", line: null })).toBe(
      "src/a.ts",
    );
  });
});

describe("findingLocationText for the whole pull request", () => {
  test("gives the word for a finding without a path", () => {
    expect(findingLocationText({ path: null, line: null })).toBe("PR 全体");
  });

  test("gives the word the caller passes for a finding without a path", () => {
    expect(findingLocationText({ path: null, line: null }, "変更全体")).toBe(
      "変更全体",
    );
  });

  test("keeps the path of a finding when the caller passes a word", () => {
    expect(findingLocationText({ path: "src/a.ts", line: 3 }, "変更全体")).toBe(
      "src/a.ts:3",
    );
  });
});

describe("shortSha", () => {
  test("keeps the first 7 characters", () => {
    expect(shortSha("0123456789abcdef")).toBe("0123456");
  });
});

describe("REVIEW_FINDING_LABELS", () => {
  test("holds the same labels as the server in the same order", () => {
    expect(REVIEW_FINDING_LABELS).toEqual([...FINDING_LABELS]);
  });

  test("names every label", () => {
    const labels: readonly string[] = REVIEW_FINDING_LABELS;

    expect(labels).toEqual(Object.keys(REVIEW_FINDING_LABEL_TEXT));
  });
});

describe("REVIEW_FINDING_DEPTH_TEXT", () => {
  test("says the same words as the server", () => {
    expect(REVIEW_FINDING_DEPTH_TEXT).toEqual(FINDING_DEPTH_TEXTS);
  });
});

describe("mustDepthRows", () => {
  const COUNTS = { reproduced: 1, traced: 2, guessed: 0, unrecorded: 3 };

  test("holds the keys of the server in the same order", () => {
    expect(mustDepthRows(COUNTS).map(({ key }) => key)).toEqual([
      ...MUST_DEPTH_KEYS,
    ]);
  });

  test("leaves out the reproduced ones of the reviews before the pull request", () => {
    expect(mustDepthRows(COUNTS, true).map(({ key }) => key)).toEqual([
      "traced",
      "guessed",
      "unrecorded",
    ]);
  });

  test("names every depth with its count", () => {
    expect(
      mustDepthRows(COUNTS).map(({ label, count }) => [label, count]),
    ).toEqual([
      ["MUST（再現した）", 1],
      ["MUST（道筋を示した）", 2],
      ["MUST（推測）", 0],
      ["MUST（深さの記録なし）", 3],
    ]);
  });
});

describe("REVIEW_REPORT_HEADINGS", () => {
  test("lists the headings in the order that the report shows them", () => {
    expect(Object.values(REVIEW_REPORT_HEADINGS)).toEqual([
      "概要",
      "指摘",
      "確かめていないこと",
      "確かめたこと",
    ]);
  });
});
