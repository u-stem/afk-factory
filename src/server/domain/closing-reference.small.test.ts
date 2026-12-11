import { describe, expect, test } from "bun:test";

import {
  closingSections,
  commitClosingReferences,
  factoryClosedIssue,
  neutraliseClosingKeywords,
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

const URL = "https://github.com/acme/api/issues";

describe("neutraliseClosingKeywords", () => {
  test.each([
    ["Closes #20", "`Closes` #20"],
    ["close #12", "`close` #12"],
    ["closed #12", "`closed` #12"],
    ["Fix #12", "`Fix` #12"],
    ["fixes #12", "`fixes` #12"],
    ["FIXED #12", "`FIXED` #12"],
    ["resolve #12", "`resolve` #12"],
    ["Resolves #12", "`Resolves` #12"],
    ["rEsOlVeD #12", "`rEsOlVeD` #12"],
  ])("wraps each of the nine keywords (%s)", (before, after) => {
    expect(neutraliseClosingKeywords(before)).toBe(after);
  });

  test.each([
    ["Fixes: #23", "`Fixes`: #23"],
    ["Fixes : #23", "`Fixes` : #23"],
    ["Fixes:#23", "`Fixes`:#23"],
    ["Fixes   #12", "`Fixes`   #12"],
    ["Fixes\t#12", "`Fixes`\t#12"],
    ["Fixes\u00a0#12", "`Fixes`\u00a0#12"],
    ["Fixes \\#35", "`Fixes` \\#35"],
    ["**Fixes:** #22", "**`Fixes`:** #22"],
    ["**Fixes** #22", "**`Fixes`** #22"],
  ])(
    "wraps the keyword before a reference after a colon or white space (%j)",
    (before, after) => {
      expect(neutraliseClosingKeywords(before)).toBe(after);
    },
  );

  test.each([
    ["Fixes #25, #26", "`Fixes` #25, #26"],
    ["fixes GH-29", "`fixes` GH-29"],
    ["Fixes acme/api#3", "`Fixes` acme/api#3"],
    [`Resolves ${URL}/31`, `\`Resolves\` ${URL}/31`],
    [
      `Resolves www.github.com/acme/api/issues/31`,
      "`Resolves` www.github.com/acme/api/issues/31",
    ],
    [`Resolves <${URL}/30>`, `\`Resolves\` <${URL}/30>`],
    [`Fixes [the issue](${URL}/24)`, `\`Fixes\` [the issue](${URL}/24)`],
    [
      `Fixes [the issue][r]\n\n[r]: ${URL}/28`,
      `\`Fixes\` [the issue][r]\n\n[r]: ${URL}/28`,
    ],
    [
      `Fixes <a href="${URL}/27">the issue</a>`,
      `\`Fixes\` <a href="${URL}/27">the issue</a>`,
    ],
  ])(
    "wraps the keyword before every form that can become a reference (%j)",
    (before, after) => {
      expect(neutraliseClosingKeywords(before)).toBe(after);
    },
  );

  test("wraps every keyword of a text", () => {
    expect(
      neutraliseClosingKeywords(
        "Fixes #1, closes #2 and resolves acme/api#3. See #4.",
      ),
    ).toBe("`Fixes` #1, `closes` #2 and `resolves` acme/api#3. See #4.");
  });

  test("wraps only the keyword that has a reference after it", () => {
    expect(neutraliseClosingKeywords("This fixes the bug. Fixes #12")).toBe(
      "This fixes the bug. `Fixes` #12",
    );
  });

  test.each([
    "this fixes the bug",
    "See #12",
    "Related to #12 and acme/blog#3",
    "Issue #12 is related",
    "prefixes #12",
    "Closes",
    "Closes the gap",
    "fixes: nothing here",
    "Closes#12",
    "Fixes\n#30",
    "Fixes `#21`",
    "Resolves `https://github.com/acme/api/issues/23`",
    "`Fixes` #22",
    "`Closes` #36, #37",
    "本文\n\n- 変更点",
  ])("does not touch text that cannot close (%j)", (text) => {
    expect(neutraliseClosingKeywords(text)).toBe(text);
  });

  describe("code", () => {
    test.each([
      ["a fenced block", "```\nFixes #28\n```"],
      ["a fenced block with an info string", "```ts\nFixes #28\n```"],
      ["a tilde fence", "~~~\nFixes #28\n~~~"],
      ["a fence that three spaces indent", "   ```\nFixes #28\n   ```"],
      ["a block closed by a longer fence", "```\nFixes #28\n````"],
      ["a block with CRLF line breaks", "```\r\nFixes #28\r\n```\r\n"],
      ["a code span", "`Fixes #12`"],
      ["a code span of two backticks", "``Fixes #12``"],
      ["a code span after text", "see `Fixes #12` here"],
    ])("leaves %s as it was", (_name, text) => {
      expect(neutraliseClosingKeywords(text)).toBe(text);
    });

    test("wraps the keyword after a fenced block", () => {
      expect(neutraliseClosingKeywords("```\nx\n```\nFixes #12")).toBe(
        "```\nx\n```\n`Fixes` #12",
      );
    });

    test("wraps the keyword outside a code span on the same line", () => {
      expect(neutraliseClosingKeywords("`a` Fixes #12 `b`")).toBe(
        "`a` `Fixes` #12 `b`",
      );
    });

    test.each([
      ["an unclosed fence", "```\nFixes #28", "```\n`Fixes` #28"],
      [
        "a fence closed by a shorter fence",
        "````\nFixes #28\n```",
        "````\n`Fixes` #28\n```",
      ],
      [
        "a fence closed by another mark",
        "```\nFixes #28\n~~~",
        "```\n`Fixes` #28\n~~~",
      ],
      [
        "a backtick fence with a backtick in the info",
        "``` a`b\nFixes #28\n```",
        "``` a`b\n`Fixes` #28\n```",
      ],
      [
        "a block that four spaces indent",
        "    ```\nFixes #28\n    ```",
        "    ```\n`Fixes` #28\n    ```",
      ],
      ["an unclosed backtick", "`Fixes #12", "``Fixes` #12"],
      ["backticks of different lengths", "``Fixes #12`", "```Fixes` #12`"],
      ["escaped backticks", "\\`Fixes #12\\`", "\\``Fixes` #12\\`"],
      ["a code span over two lines", "`a\nFixes #12`", "`a\n`Fixes` #12`"],
    ])(
      "wraps the keyword in %s, because it is not code",
      (_name, before, after) => {
        expect(neutraliseClosingKeywords(before)).toBe(after);
      },
    );

    test("wraps inside a code span too when the text has a `<`", () => {
      expect(neutraliseClosingKeywords("`Fixes #12` <b>x</b>")).toBe(
        "``Fixes` #12` <b>x</b>",
      );
    });

    test("wraps inside a fenced block too when the text has a `<`", () => {
      expect(
        neutraliseClosingKeywords("<div>\n```\nFixes #12\n```\n</div>"),
      ).toBe("<div>\n```\n`Fixes` #12\n```\n</div>");
    });
  });

  test("gives the same text when it runs twice", () => {
    const once = neutraliseClosingKeywords(
      `Fixes #12, closes acme/api#3\n\n\`\`\`\nFixes #1\n\`\`\``,
    );

    expect(neutraliseClosingKeywords(once)).toBe(once);
  });

  test("answers in a short time for a long run of spaces", () => {
    const body = `closes${" ".repeat(200_000)}x`;
    const started = performance.now();

    neutraliseClosingKeywords(body);

    expect(performance.now() - started).toBeLessThan(500);
  });

  test("answers in a short time for many keywords without a reference", () => {
    const body = "fix ".repeat(100_000);
    const started = performance.now();

    neutraliseClosingKeywords(body);

    expect(performance.now() - started).toBeLessThan(500);
  });

  test("answers in a short time for a long line of backticks", () => {
    const body = "`a``b```c````d".repeat(20_000);
    const started = performance.now();

    neutraliseClosingKeywords(body);

    expect(performance.now() - started).toBeLessThan(1000);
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

  test("lists every item of a comma list", () => {
    expect(
      commitClosingReferences(["Fixes #25, #26,#27 , acme/api#3"], undefined),
    ).toEqual(["#25", "#26", "#27", "acme/api#3"]);
  });

  test("lists only the first item of a list with and", () => {
    expect(commitClosingReferences(["Fixes #21 and #22"], undefined)).toEqual([
      "#21",
    ]);
  });

  test("lists the item of each keyword of a line", () => {
    expect(
      commitClosingReferences(["Fixes #1, closes #2 and #3"], undefined),
    ).toEqual(["#1", "#2"]);
  });

  test.each([
    ["a plain URL", `Resolves ${URL}/31`],
    ["a URL without a scheme", "Resolves github.com/acme/api/issues/31"],
    ["a URL with www", "Resolves www.github.com/acme/api/issues/31"],
    ["an angle URL", `Resolves <${URL}/31>`],
    ["a URL with a fragment", `Resolves ${URL}/31#issuecomment-5`],
    ["a Markdown link", `Fixes [the issue](${URL}/31)`],
    ["a Markdown link in angle brackets", `Fixes [x](<${URL}/31>)`],
    ["a reference link", `Fixes [the issue][r]\n\n[r]: ${URL}/31`],
    ["a collapsed reference link", `Fixes [r][]\n\n[R]: ${URL}/31`],
    ["a shortcut reference link", `Fixes [r]\n\n[r]: <${URL}/31>`],
    ["an HTML anchor", `Fixes <a href="${URL}/31">the issue</a>`],
    [
      "an HTML anchor with another attribute",
      `Fixes <a class="x" href='${URL}/31'>y</a>`,
    ],
  ])("lists the Issue of %s", (_name, message) => {
    expect(commitClosingReferences([message], undefined)).toEqual([
      "acme/api#31",
    ]);
  });

  test("lists the Issue of a pull request URL", () => {
    expect(
      commitClosingReferences(
        ["Fixes https://github.com/acme/api/pull/8"],
        undefined,
      ),
    ).toEqual(["acme/api#8"]);
  });

  test("lists a list of URLs", () => {
    expect(
      commitClosingReferences([`Fixes ${URL}/1, ${URL}/2`], undefined),
    ).toEqual(["acme/api#1", "acme/api#2"]);
  });

  test("lists a reference with a backslash before the hash", () => {
    expect(commitClosingReferences(["Fixes \\#35"], undefined)).toEqual([
      "#35",
    ]);
  });

  test("ignores a reference link that has no definition", () => {
    expect(
      commitClosingReferences(["Fixes [the issue][r]"], undefined),
    ).toEqual([]);
  });

  test("ignores a link to something that is not an Issue", () => {
    expect(
      commitClosingReferences(
        ["Fixes [x](https://example.com/acme/api/issues/1)"],
        undefined,
      ),
    ).toEqual([]);
  });

  test("ignores a reference after a line break", () => {
    expect(commitClosingReferences(["Fixes\n#30"], undefined)).toEqual([]);
  });

  test("ignores a reference in a code span", () => {
    expect(commitClosingReferences(["Fixes `#21`"], undefined)).toEqual([]);
  });
});
