import { describe, expect, test } from "bun:test";

import {
  findingLocationText,
  reviewModeText,
  shortSha,
} from "@/shared/review-report-text";

describe("reviewModeText", () => {
  test("says that the code was run", () => {
    expect(
      reviewModeText({ mode: "executing", executed: true, stopReason: null }),
    ).toBe("コードを動かして確かめました。");
  });

  test("says that a read-only review did not run the code", () => {
    expect(
      reviewModeText({ mode: "read_only", executed: false, stopReason: null }),
    ).toBe("コードは動かしていません。この PR は、読むだけにしています。");
  });

  test("gives the reason when the code was not run although it was allowed", () => {
    expect(
      reviewModeText({
        mode: "executing",
        executed: false,
        stopReason: "動かすのは安全でないと判断しました",
      }),
    ).toBe(
      "コードは動かしていません。理由: 動かすのは安全でないと判断しました",
    );
  });

  test("leaves the reason out when there is none", () => {
    expect(
      reviewModeText({ mode: "executing", executed: false, stopReason: null }),
    ).toBe("コードは動かしていません。");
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

describe("shortSha", () => {
  test("keeps the first 7 characters", () => {
    expect(shortSha("0123456789abcdef")).toBe("0123456");
  });
});
