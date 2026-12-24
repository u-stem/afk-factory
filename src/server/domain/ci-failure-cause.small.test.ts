import { describe, expect, test } from "bun:test";

import {
  answeredCause,
  combinedCause,
  isFetchFailureOnly,
} from "@/server/domain/ci-failure-cause";

const EXIT = "##[error]Process completed with exit code 1.";

function fetchOnly(...lines: string[]) {
  return isFetchFailureOnly({ text: lines.join("\n"), cut: false });
}

describe("isFetchFailureOnly", () => {
  test.each([
    "error: GET https://registry.npmjs.org/zod - 403",
    "error: GET https://registry.npmjs.org/zod - 429",
    "error: GET https://registry.npmjs.org/zod - 503",
    "npm error code E403",
    "npm ERR! code ENOTFOUND",
    "npm error code EAI_AGAIN",
    "curl: (22) The requested URL returned error: 502",
    "curl: (6) Could not resolve host: example.com",
    "fatal: unable to access 'https://github.com/a/b/': Could not resolve host: github.com",
    "fatal: unable to access 'https://github.com/a/b/': The requested URL returned error: 500",
  ])("is true when the only failure is %s", (line) => {
    expect(fetchOnly("installing", line, EXIT)).toBe(true);
  });

  test("allows the lines that follow a failed fetch", () => {
    expect(
      fetchOnly(
        "npm error code E503",
        "npm error 503 Service Unavailable - GET https://registry.npmjs.org/zod",
        "npm error",
        "error: zod@4 failed to resolve",
        EXIT,
      ),
    ).toBe(true);
  });

  test.each([
    "error: GET https://registry.npmjs.org/zod - 404",
    "npm error code ELIFECYCLE",
    "(fail) adds two numbers",
  ])("is false when another failure is there: %s", (line) => {
    expect(
      fetchOnly("error: GET https://registry.npmjs.org/zod - 403", line, EXIT),
    ).toBe(false);
  });

  test("is false when no line names a failed fetch", () => {
    expect(fetchOnly("done", EXIT)).toBe(false);
  });

  test("is false when lines of the log were left out", () => {
    expect(
      isFetchFailureOnly({
        text: "error: GET https://registry.npmjs.org/zod - 403",
        cut: true,
      }),
    ).toBe(false);
  });
});

describe("answeredCause", () => {
  test("takes the cause of the number", () => {
    expect(
      answeredCause(
        [
          { number: 1, cause: "unrelated" },
          { number: 2, cause: "pull_request" },
        ],
        2,
      ),
    ).toBe("pull_request");
  });

  test("cannot decide a number that is not answered", () => {
    expect(answeredCause([{ number: 1, cause: "unrelated" }], 2)).toBe(
      "undecided",
    );
  });

  test("cannot decide a number that is answered twice", () => {
    expect(
      answeredCause(
        [
          { number: 1, cause: "unrelated" },
          { number: 1, cause: "unrelated" },
        ],
        1,
      ),
    ).toBe("undecided");
  });
});

describe("combinedCause", () => {
  test.each([
    [["unrelated", "undecided"], "undecided"],
    [["unrelated", "undecided", "pull_request"], "pull_request"],
    [["pull_request", "base_combination"], "base_combination"],
    [["unrelated", "unrelated"], "unrelated"],
    [[], "undecided"],
  ] as const)("takes one cause of %p", (causes, cause) => {
    expect(combinedCause(causes, true)).toBe(cause);
  });

  test("does not blame the combination when the base did not advance", () => {
    expect(combinedCause(["base_combination"], false)).toBe("undecided");
    expect(combinedCause(["base_combination", "pull_request"], false)).toBe(
      "pull_request",
    );
  });
});
