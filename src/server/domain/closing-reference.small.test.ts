import { describe, expect, test } from "bun:test";

import {
  closingSections,
  commitClosingReferences,
  factoryClosedIssue,
  neutraliseClosingReferences,
} from "@/server/domain/closing-reference";

const ISSUE = { repository: "acme/blog", repositoryId: "R_1", number: 27 };
const SAME = { githubId: "R_1", fullName: "acme/blog" };

describe("closingSections", () => {
  test("closes the Issue by its number when the pull request is in the same repository", () => {
    expect(closingSections(ISSUE, SAME)).toEqual(["Closes #27"]);
  });

  test("tells the repository by its ID, also when the name changed", () => {
    expect(
      closingSections(ISSUE, { githubId: "R_1", fullName: "acme/new" }),
    ).toEqual(["Closes #27"]);
  });

  test("adds nothing for another repository with the same name but another ID", () => {
    expect(
      closingSections(ISSUE, { githubId: "R_2", fullName: "acme/blog" }),
    ).toEqual([]);
  });

  test("compares the names without regard to case when the pull request has no ID", () => {
    expect(
      closingSections(ISSUE, { githubId: null, fullName: "Acme/Blog" }),
    ).toEqual(["Closes #27"]);
  });

  test("adds nothing for a repository of another name when the pull request has no ID", () => {
    expect(
      closingSections(ISSUE, { githubId: null, fullName: "acme/news" }),
    ).toEqual([]);
  });

  test.each([0, -1, 1.5, Number.NaN, 2 ** 60])(
    "adds nothing for a number that is not a positive integer (%s)",
    (number) => {
      expect(closingSections({ ...ISSUE, number }, SAME)).toEqual([]);
    },
  );
});

describe("factoryClosedIssue", () => {
  test("returns the Issue when the factory closes it", () => {
    expect(factoryClosedIssue(ISSUE, SAME)).toEqual(ISSUE);
  });

  test("returns nothing when the factory does not close it", () => {
    expect(
      factoryClosedIssue(ISSUE, { githubId: "R_2", fullName: "acme/other" }),
    ).toBeUndefined();
  });
});

describe("neutraliseClosingReferences", () => {
  test.each([
    ["Closes #12", "Closes `#12`"],
    ["close #12", "close `#12`"],
    ["closed #12", "closed `#12`"],
    ["Fix #12", "Fix `#12`"],
    ["fixes #12", "fixes `#12`"],
    ["FIXED #12", "FIXED `#12`"],
    ["resolve #12", "resolve `#12`"],
    ["Resolves #12", "Resolves `#12`"],
    ["rEsOlVeD #12", "rEsOlVeD `#12`"],
  ])("wraps the reference after the keyword (%s)", (before, after) => {
    expect(neutraliseClosingReferences(before)).toBe(after);
  });

  test.each([
    ["Fixes: #12", "Fixes: `#12`"],
    ["Fixes : #12", "Fixes : `#12`"],
    ["Fixes:#12", "Fixes:`#12`"],
    ["Fixes   #12", "Fixes   `#12`"],
    ["Fixes\t#12", "Fixes\t`#12`"],
    ["Fixes\n#12", "Fixes\n`#12`"],
    ["Fixes #12", "Fixes `#12`"],
    ["**Fixes** #12", "**Fixes** `#12`"],
    ["**Fixes:** #12", "**Fixes:** `#12`"],
  ])(
    "wraps the reference after a colon or white space (%j)",
    (before, after) => {
      expect(neutraliseClosingReferences(before)).toBe(after);
    },
  );

  test.each([
    ["Fixes acme/blog#12", "Fixes `acme/blog#12`"],
    ["closes Acme/my-repo.js#3", "closes `Acme/my-repo.js#3`"],
    ["Fixes GH-12", "Fixes `GH-12`"],
    [
      "Fixes https://github.com/acme/blog/issues/12",
      "Fixes `https://github.com/acme/blog/issues/12`",
    ],
    [
      "Closes http://www.github.com/acme/blog/pull/9",
      "Closes `http://www.github.com/acme/blog/pull/9`",
    ],
    [
      "Closes https://GitHub.com/acme/blog/issues/12#issuecomment-5",
      "Closes `https://GitHub.com/acme/blog/issues/12#issuecomment-5`",
    ],
    [
      "Closes <https://github.com/acme/blog/issues/12>",
      "Closes `<https://github.com/acme/blog/issues/12>`",
    ],
  ])("wraps a qualified reference or a URL (%s)", (before, after) => {
    expect(neutraliseClosingReferences(before)).toBe(after);
  });

  test("wraps each keyword and reference pair and leaves the rest as it was", () => {
    expect(
      neutraliseClosingReferences(
        "Fixes #1, closes #2 and resolves acme/api#3. See #4.",
      ),
    ).toBe("Fixes `#1`, closes `#2` and resolves `acme/api#3`. See #4.");
  });

  test("leaves a reference without a keyword in a list as it was", () => {
    expect(neutraliseClosingReferences("Fixes #1, #2 and #3")).toBe(
      "Fixes `#1`, #2 and #3",
    );
  });

  test.each([
    "See #12",
    "Related to #12 and acme/blog#3",
    "Part of https://github.com/acme/blog/issues/12",
    "Issue #12 is related",
    "prefixes #12",
    "Closes",
    "Closes the gap",
    "fix the build in #12",
    "Fixes `#12`",
    "Closes#12",
  ])("does not touch text that does not close (%s)", (text) => {
    expect(neutraliseClosingReferences(text)).toBe(text);
  });

  test("wraps the reference inside a code span as well, because telling code from text needs a Markdown parse", () => {
    expect(neutraliseClosingReferences("`Fixes #12`")).toBe("`Fixes `#12``");
  });

  test("wraps the reference in a fenced block as well", () => {
    expect(neutraliseClosingReferences("```\nFixes #12\n```")).toBe(
      "```\nFixes `#12`\n```",
    );
  });

  test("wraps the reference in an HTML comment", () => {
    expect(neutraliseClosingReferences("<!-- Closes #12 -->")).toBe(
      "<!-- Closes `#12` -->",
    );
  });

  test("gives the same text when it runs twice", () => {
    const once = neutraliseClosingReferences("Fixes #12, closes acme/api#3");

    expect(neutraliseClosingReferences(once)).toBe(once);
  });

  test("keeps a text without a closing reference as it was", () => {
    expect(neutraliseClosingReferences("本文\n\n- 変更点")).toBe(
      "本文\n\n- 変更点",
    );
  });

  test("answers in a short time for a long run of spaces", () => {
    const body = `closes${" ".repeat(200_000)}x`;
    const started = performance.now();

    neutraliseClosingReferences(body);

    expect(performance.now() - started).toBeLessThan(500);
  });

  test("answers in a short time for many keywords without a reference", () => {
    const body = "fix ".repeat(100_000);
    const started = performance.now();

    neutraliseClosingReferences(body);

    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe("commitClosingReferences", () => {
  test("lists the references in the order they appear", () => {
    expect(
      commitClosingReferences(
        ["feat: add a thing\n\nFixes #12", "fix: more\n\nCloses acme/api#3"],
        undefined,
      ),
    ).toEqual(["#12", "acme/api#3"]);
  });

  test("shows a URL as a repository-qualified reference", () => {
    expect(
      commitClosingReferences(
        ["Resolves https://github.com/acme/api/issues/7"],
        undefined,
      ),
    ).toEqual(["acme/api#7"]);
  });

  test("shows a GH-style reference like a plain one", () => {
    expect(commitClosingReferences(["Fixes GH-9"], undefined)).toEqual(["#9"]);
  });

  test("lists a reference once", () => {
    expect(
      commitClosingReferences(
        ["Fixes #12", "closes #12", "Fixes ACME/API#3", "fixes acme/api#3"],
        undefined,
      ),
    ).toEqual(["#12", "ACME/API#3"]);
  });

  test("leaves out the Issue that the factory closes", () => {
    expect(commitClosingReferences(["Fixes #27", "Closes #28"], ISSUE)).toEqual(
      ["#28"],
    );
  });

  test("leaves out the Issue that the factory closes when it is written with the repository", () => {
    expect(
      commitClosingReferences(["Fixes Acme/Blog#27", "Closes acme/news#27"], {
        ...ISSUE,
      }),
    ).toEqual(["acme/news#27"]);
  });

  test("keeps the Issue of the same number when the factory closes nothing", () => {
    expect(commitClosingReferences(["Fixes #27"], undefined)).toEqual(["#27"]);
  });

  test("ignores a mention without a keyword", () => {
    expect(
      commitClosingReferences(["See #12", "Part of #3"], undefined),
    ).toEqual([]);
  });

  test("ignores a number that no Issue can have", () => {
    expect(
      commitClosingReferences(
        ["Fixes #0", `Fixes #${"9".repeat(30)}`],
        undefined,
      ),
    ).toEqual([]);
  });

  test("finds a reference in a message of several lines", () => {
    expect(
      commitClosingReferences(
        ["fix: a thing\n\nLong text.\n\nCloses: #5\nCo-Authored-By: x"],
        undefined,
      ),
    ).toEqual(["#5"]);
  });
});
