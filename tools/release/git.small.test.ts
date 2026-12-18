import { describe, expect, test } from "bun:test";

import { parseCommits } from "./git";

const NUL = "\0";

describe("parseCommits", () => {
  test("reads four fields for each commit", () => {
    const text = [
      "h1",
      "p1",
      "feat: a",
      "body\n",
      "h2",
      "p2 p3",
      "Merge",
      "",
      "",
    ].join(NUL);

    expect(parseCommits(text)).toEqual([
      { subject: "feat: a", body: "body\n", isMerge: false },
      { subject: "Merge", body: "", isMerge: true },
    ]);
  });

  test("reads no commit from empty output", () => {
    expect(parseCommits("")).toEqual([]);
  });

  test("refuses output that does not hold whole commits", () => {
    expect(() => parseCommits(["h1", "p1", "fix: a", ""].join(NUL))).toThrow(
      "Could not read the output of git log.",
    );
  });
});
