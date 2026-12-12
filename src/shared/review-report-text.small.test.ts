import { describe, expect, test } from "bun:test";

import {
  findingLocationText,
  reviewModeText,
  reviewStopReasonLabel,
  shortSha,
} from "@/shared/review-report-text";

describe("reviewModeText", () => {
  test("says that the code was run", () => {
    expect(reviewModeText({ mode: "executing", executed: true })).toBe(
      "コードを動かして確かめました。",
    );
  });

  test("says that a read-only review did not run the code", () => {
    expect(reviewModeText({ mode: "read_only", executed: false })).toBe(
      "コードは動かしていません。この PR は、読むだけにしています。",
    );
  });

  test("does not carry the reason, which the agent may have written", () => {
    expect(reviewModeText({ mode: "executing", executed: false })).toBe(
      "コードは動かしていません。",
    );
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
});

describe("shortSha", () => {
  test("keeps the first 7 characters", () => {
    expect(shortSha("0123456789abcdef")).toBe("0123456");
  });
});
