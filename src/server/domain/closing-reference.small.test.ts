import { describe, expect, test } from "bun:test";

import { closingSections } from "@/server/domain/closing-reference";

const ISSUE = { repository: "acme/blog", repositoryId: "R_1", number: 27 };
const SAME = { githubId: "R_1", fullName: "acme/blog" };

describe("closingSections", () => {
  test("closes the Issue by its number when the pull request is in the same repository", () => {
    expect(closingSections("本文", ISSUE, SAME)).toEqual(["Closes #27"]);
  });

  test("tells the repository by its ID, also when the name changed", () => {
    expect(
      closingSections("本文", ISSUE, { githubId: "R_1", fullName: "acme/new" }),
    ).toEqual(["Closes #27"]);
  });

  test("adds nothing for another repository with the same name but another ID", () => {
    expect(
      closingSections("本文", ISSUE, {
        githubId: "R_2",
        fullName: "acme/blog",
      }),
    ).toEqual([]);
  });

  test("compares the names without regard to case when the pull request has no ID", () => {
    expect(
      closingSections("本文", ISSUE, { githubId: null, fullName: "Acme/Blog" }),
    ).toEqual(["Closes #27"]);
  });

  test("adds nothing for a repository of another name when the pull request has no ID", () => {
    expect(
      closingSections("本文", ISSUE, { githubId: null, fullName: "acme/news" }),
    ).toEqual([]);
  });

  test.each([0, -1, 1.5, Number.NaN, 2 ** 60])(
    "adds nothing for a number that is not a positive integer (%s)",
    (number) => {
      expect(closingSections("本文", { ...ISSUE, number }, SAME)).toEqual([]);
    },
  );

  test.each([
    "Closes #27",
    "closes #27",
    "CLOSED #27",
    "Close #27",
    "fix #27",
    "Fixes #27",
    "fixed: #27",
    "Resolve #27",
    "resolves  #27",
    "RESOLVED:#27",
    "Closes acme/blog#27",
    "fixes ACME/Blog#27",
  ])("adds nothing when the body already closes the Issue (%s)", (text) => {
    expect(closingSections(`本文\n\n${text}\n\n続き`, ISSUE, SAME)).toEqual([]);
  });

  test("finds the words in a sentence and in a body with CRLF line endings", () => {
    expect(closingSections("This closes #27 maybe\r\n", ISSUE, SAME)).toEqual(
      [],
    );
  });

  test.each([
    "Closes #270",
    "Closes #2",
    "Closes acme/news#27",
    "Closes #28",
    "disclosed #27",
    "Closes\n#27",
    "Closes#27",
    "see #27",
    "prefixes #27",
  ])(
    "still adds the line when the text does not close the Issue (%s)",
    (text) => {
      expect(closingSections(text, ISSUE, SAME)).toEqual(["Closes #27"]);
    },
  );

  test("answers in a short time for a long run of spaces", () => {
    const body = `closes${" ".repeat(200_000)}x`;
    const started = performance.now();

    closingSections(body, ISSUE, SAME);

    expect(performance.now() - started).toBeLessThan(500);
  });
});
