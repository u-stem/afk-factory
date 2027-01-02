import { describe, expect, test } from "bun:test";

import { commentsProblem } from "./plan";

const printed = (stdout: string, exitCode = 0) =>
  ({ exitCode, stdout, stderr: "" }) as const;

describe("commentsProblem", () => {
  test.each([
    ["no comments", { comments: [] }],
    [
      "a comment with more fields",
      { comments: [{ body: "a", viewerDidAuthor: true, id: "1" }] },
    ],
  ])("finds nothing wrong with %s", (_case, answer) => {
    expect(commentsProblem(printed(JSON.stringify(answer)))).toBeUndefined();
  });

  test.each([
    [
      "has no author field",
      printed('{"comments":[{"body":"a"}]}'),
      "the comments have another shape",
    ],
    ["is not JSON", printed("nothing"), "the comments are not JSON"],
    ["failed", printed("", 1), "gh exited with 1"],
    ["did not end", "stopped", "gh was stopped"],
  ] as const)("tells when the answer %s", (_case, result, problem) => {
    expect(commentsProblem(result)).toBe(problem);
  });
});
