import { describe, expect, test } from "bun:test";

import {
  closingSections,
  commitClosingReferences,
  factoryClosedIssue,
  MESSAGE_READ_LIMIT,
  neutraliseClosingKeywords,
  TOTAL_READ_LIMIT,
} from "@/server/domain/closing-reference";

const ISSUE = { repository: "acme/blog", repositoryId: "R_1", number: 27 };
const SAME = { githubId: "R_1", fullName: "acme/blog" };

describe("closingSections", () => {
  test("closes the Issue by its number when the pull request is in the same repository", () => {
    expect(closingSections(ISSUE, SAME)).toEqual(["Closes #27"]);
  });

  test("refers to the Issue without closing it when the pull request does not close it", () => {
    expect(closingSections(ISSUE, SAME, false)).toEqual(["Refs #27"]);
  });

  test("adds nothing for another repository also when it only refers to the Issue", () => {
    expect(
      closingSections(ISSUE, { githubId: "R_2", fullName: "acme/blog" }, false),
    ).toEqual([]);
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
    ["Fixes #12", "`Fixes` #12"],
    ["Fixes #12", "`Fixes` #12"],
    ["Fixes　#12", "`Fixes`　#12"],
    ["Fixes \\#35", "`Fixes` \\#35"],
    ["**Fixes:** #22", "**`Fixes`:** #22"],
    ["**Fixes** #22", "**`Fixes`** #22"],
    ["_Fixes #22_", "_`Fixes` #22_"],
    ["*Fixes #22*", "*`Fixes` #22*"],
  ])(
    "wraps the keyword before a reference after a colon or white space (%j)",
    (before, after) => {
      expect(neutraliseClosingKeywords(before)).toBe(after);
    },
  );

  test.each([
    ["Fixes **#5**", "`Fixes` **#5**"],
    ["Fixes _#5_", "`Fixes` _#5_"],
    ["Fixes (#5)", "`Fixes` (#5)"],
    ['Fixes "#5"', '`Fixes` "#5"'],
    ["Fixes - #5", "`Fixes` - #5"],
    ["Fixes `#21`", "`Fixes` `#21`"],
    ["Fixes: -#5", "`Fixes`: -#5"],
  ])(
    "wraps the keyword before a reference behind up to three marks (%j)",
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
      "Resolves www.github.com/acme/api/issues/31",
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

  test.each([
    ["Cloſes #1", "`Cloſes` #1"],
    ["fixeſ #1", "`fixeſ` #1"],
    ["reſolves #1", "`reſolves` #1"],
    ["cloſeſ #1", "`cloſeſ` #1"],
    ["ReSoLVeD #1", "`ReSoLVeD` #1"],
  ])(
    "wraps a keyword that Unicode case folding makes (%s)",
    (before, after) => {
      expect(neutraliseClosingKeywords(before)).toBe(after);
    },
  );

  describe("character references", () => {
    test.each([
      ["Fixes&#32;#12", "Fixes&amp;#32;#12"],
      ["Fixes &#35;12", "`Fixes` &amp;#35;12"],
      ["Fi&#120;es #12", "Fi&amp;#120;es #12"],
      ["Fi&#x78;es #12", "Fi&amp;#x78;es #12"],
      ["Fi&#X78;es #12", "Fi&amp;#X78;es #12"],
      ["Fixes&colon; #12", "Fixes&amp;colon; #12"],
      ["Fixes&nbsp;#12", "Fixes&amp;nbsp;#12"],
      ["Fixes&Tab;#12", "Fixes&amp;Tab;#12"],
      ["Fi&#120es #12", "Fi&amp;#120es #12"],
      ["Fixes&#32#12", "Fixes&amp;#32#12"],
      ["Fixes&#0000000032;#12", "Fixes&amp;#0000000032;#12"],
      ["Fixes&#x20#12", "Fixes&amp;#x20#12"],
      [
        "Fixes&#12345678901234567890;#12",
        "Fixes&amp;#12345678901234567890;#12",
      ],
      ["Fixes&Tab#12", "Fixes&Tab#12"],
    ])("makes a character reference plain text (%s)", (before, after) => {
      expect(neutraliseClosingKeywords(before)).toBe(after);
    });

    test("wraps the keyword before the character reference of an angle bracket", () => {
      expect(neutraliseClosingKeywords(`Fixes &lt;${URL}/5&gt;`)).toBe(
        `\`Fixes\` &lt;${URL}/5&gt;`,
      );
    });

    test.each([
      "a &lt; b",
      "a &gt; b &amp; c",
      "say &quot;x&quot; &apos;y&apos;",
      "&amp;#32;",
      "AT&T",
      "a & b",
      "&#;",
      "&#x;",
      "&#xg;",
      "&;",
    ])("does not touch %j", (text) => {
      expect(neutraliseClosingKeywords(text)).toBe(text);
    });

    test("makes a character reference that only looks like one plain too", () => {
      expect(neutraliseClosingKeywords("AT&Co; rules")).toBe(
        "AT&amp;Co; rules",
      );
    });

    test("gives the same text when it runs twice", () => {
      const once = neutraliseClosingKeywords(
        "Fixes&#32;#1 Fi&#120;es #2 Fixes &#35;3 Fixes&colon; #4",
      );

      expect(neutraliseClosingKeywords(once)).toBe(once);
    });
  });

  test.each([
    ["ﬁxes #1", "`ﬁxes` #1"],
    ["ﬁxed: #1", "`ﬁxed`: #1"],
    ["ﬁx #1", "`ﬁx` #1"],
    ["ﬁX #1", "`ﬁX` #1"],
    ["FIxes #1", "`FIxes` #1"],
  ])(
    "wraps a keyword with the ligature fi, and keeps its characters (%s)",
    (before, after) => {
      expect(neutraliseClosingKeywords(before)).toBe(after);
    },
  );

  test.each([
    ["Fixes\f#1", "`Fixes`\f#1"],
    ["Fixes\v#1", "`Fixes`\v#1"],
    ["Fixes\r#1", "`Fixes`\r#1"],
    ["Fixes:\f#1", "`Fixes`:\f#1"],
    ["Fixes\r\n#1", "Fixes\r\n#1"],
  ])(
    "wraps the keyword before a form feed, a vertical tab or a bare CR (%j)",
    (before, after) => {
      expect(neutraliseClosingKeywords(before)).toBe(after);
    },
  );

  test("keeps the closing line of the factory when a bare CR is in the next line", () => {
    expect(
      neutraliseClosingKeywords("Closes #27\r\nFixes\r#1", ["Closes #27"]),
    ).toBe("Closes #27\r\n`Fixes`\r#1");
  });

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
    "bugfixes #12",
    "Closes",
    "Closes the gap",
    "fixes: nothing here",
    "Closes#12",
    "Fixes\n#30",
    "`Fixes` #22",
    "`Closes` #36, #37",
    "fixer #12",
    "closer to #12",
    "日本語Fixes #12",
    "Fi<!-- -->xes #12",
    "ﬂixes #12",
    "本文\n\n- 変更点",
  ])("does not touch text that cannot close (%j)", (text) => {
    expect(neutraliseClosingKeywords(text)).toBe(text);
  });

  describe("code is not told from text", () => {
    test.each([
      ["a fenced block", "```\nFixes #28\n```", "```\n`Fixes` #28\n```"],
      ["a code span", "`Fixes #12`", "``Fixes` #12`"],
      ["a code span of two backticks", "``Fixes #12``", "```Fixes` #12``"],
      ["an HTML comment", "<!-- Closes #12 -->", "<!-- `Closes` #12 -->"],
      [
        "a fence in a list item, then a shallow line, then a column-0 fence",
        "- ```\n  x\nFixes #5\n```",
        "- ```\n  x\n`Fixes` #5\n```",
      ],
      [
        "a backtick left open on the previous line",
        "`a\n`b` Fixes #5 `c`",
        "`a\n`b` `Fixes` #5 `c`",
      ],
      [
        "a table row that splits a backtick pair",
        "| `x | Fixes #5 | y` |",
        "| `x | `Fixes` #5 | y` |",
      ],
      [
        "bare carriage returns inside a code span",
        "`a\rFixes #5\rb`",
        "`a\r`Fixes` #5\rb`",
      ],
      [
        "an HTML block with a fence",
        "<div>\n```\nFixes #12\n```\n</div>",
        "<div>\n```\n`Fixes` #12\n```\n</div>",
      ],
    ])("wraps the keyword in %s", (_name, before, after) => {
      expect(neutraliseClosingKeywords(before)).toBe(after);
    });
  });

  test("keeps a line that is the closing line of the factory, and wraps the rest", () => {
    expect(
      neutraliseClosingKeywords("Fixes #1\n\nCloses #27\n\nCloses #27 too", [
        "Closes #27",
      ]),
    ).toBe("`Fixes` #1\n\nCloses #27\n\n`Closes` #27 too");
  });

  test("keeps the closing line of the factory with a CRLF line break", () => {
    expect(
      neutraliseClosingKeywords("Fixes #1\r\nCloses #27\r\n", ["Closes #27"]),
    ).toBe("`Fixes` #1\r\nCloses #27\r\n");
  });

  test("wraps a line that only starts like the closing line of the factory", () => {
    expect(neutraliseClosingKeywords("Closes #270", ["Closes #27"])).toBe(
      "`Closes` #270",
    );
  });

  test("gives the same text when it runs twice", () => {
    const once = neutraliseClosingKeywords(
      "Fixes #12, closes acme/api#3\n\n```\nFixes #1\n```\n_Fixes #2_ Fixes (#3)",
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

  test.each([
    ["emphasis marks", `fix${"*".repeat(100_000)} x`],
    ["a long word", `fix ${"a".repeat(100_000)}`],
    ["marks and spaces", `fix${"* ".repeat(50_000)}x`],
    ["a long path", `fix ${"a/".repeat(50_000)}`],
    ["entities", "&#32".repeat(50_000)],
    ["ampersands", "&".repeat(100_000)],
    ["digits", `&#${"1".repeat(100_000)}`],
    ["hex digits", `&#x${"a".repeat(100_000)}`],
    ["ligatures", "ﬁ".repeat(100_000)],
  ])("answers in a short time for %s", (_name, body) => {
    const started = performance.now();

    neutraliseClosingKeywords(body);

    expect(performance.now() - started).toBeLessThan(1000);
  });
});

const commit = (message: string, sha = "a".repeat(40)) => ({ sha, message });

describe("commitClosingReferences", () => {
  test("lists the references in the order they appear", () => {
    expect(
      commitClosingReferences(
        [
          commit("feat: add a thing\n\nFixes #12"),
          commit("fix: more\n\nCloses acme/api#3"),
        ],
        undefined,
      ).references,
    ).toEqual(["#12", "acme/api#3"]);
  });

  test("shows a URL as a repository-qualified reference", () => {
    expect(
      commitClosingReferences(
        [commit("Resolves https://github.com/acme/api/issues/7")],
        undefined,
      ).references,
    ).toEqual(["acme/api#7"]);
  });

  test("shows a GH-style reference like a plain one", () => {
    expect(
      commitClosingReferences([commit("Fixes GH-9")], undefined).references,
    ).toEqual(["#9"]);
  });

  test("lists a reference once", () => {
    expect(
      commitClosingReferences(
        [
          commit("Fixes #12"),
          commit("closes #12"),
          commit("Fixes ACME/API#3"),
          commit("fixes acme/api#3"),
        ],
        undefined,
      ).references,
    ).toEqual(["#12", "ACME/API#3"]);
  });

  test("leaves out the Issue that the factory closes", () => {
    expect(
      commitClosingReferences(
        [commit("Fixes #27"), commit("Closes #28")],
        ISSUE,
      ).references,
    ).toEqual(["#28"]);
  });

  test("leaves out the Issue that the factory closes when it is written with the repository", () => {
    expect(
      commitClosingReferences(
        [commit("Fixes Acme/Blog#27"), commit("Closes acme/news#27")],
        { ...ISSUE },
      ).references,
    ).toEqual(["acme/news#27"]);
  });

  test("keeps the Issue of the same number when the factory closes nothing", () => {
    expect(
      commitClosingReferences([commit("Fixes #27")], undefined).references,
    ).toEqual(["#27"]);
  });

  test("ignores a mention without a keyword", () => {
    expect(
      commitClosingReferences(
        [commit("See #12"), commit("Part of #3")],
        undefined,
      ).references,
    ).toEqual([]);
  });

  test("ignores a number that no Issue can have", () => {
    expect(
      commitClosingReferences(
        [commit("Fixes #0"), commit(`Fixes #${"9".repeat(30)}`)],
        undefined,
      ).references,
    ).toEqual([]);
  });

  test("finds a reference in a message of several lines", () => {
    expect(
      commitClosingReferences(
        [commit("fix: a thing\n\nLong text.\n\nCloses: #5\nCo-Authored-By: x")],
        undefined,
      ).references,
    ).toEqual(["#5"]);
  });

  test.each([["Cloſes #5"], ["_Fixes #5_"], ["Fixes #5"], ["Fixes\t#5"]])(
    "reads the keyword the way GitHub does (%j)",
    (message) => {
      expect(
        commitClosingReferences([commit(message)], undefined).references,
      ).toEqual(["#5"]);
    },
  );

  test("ignores a keyword in the middle of a word", () => {
    expect(
      commitClosingReferences([commit("bugfixes #5")], undefined).references,
    ).toEqual([]);
  });

  test("lists every item of a comma list", () => {
    expect(
      commitClosingReferences(
        [commit("Fixes #25, #26,#27 , acme/api#3")],
        undefined,
      ).references,
    ).toEqual(["#25", "#26", "#27", "acme/api#3"]);
  });

  test("lists only the first item of a list with and", () => {
    expect(
      commitClosingReferences([commit("Fixes #21 and #22")], undefined)
        .references,
    ).toEqual(["#21"]);
  });

  test("lists the item of each keyword of a line", () => {
    expect(
      commitClosingReferences([commit("Fixes #1, closes #2 and #3")], undefined)
        .references,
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
    expect(
      commitClosingReferences([commit(message)], undefined).references,
    ).toEqual(["acme/api#31"]);
  });

  test("lists the Issue of a pull request URL", () => {
    expect(
      commitClosingReferences(
        [commit("Fixes https://github.com/acme/api/pull/8")],
        undefined,
      ).references,
    ).toEqual(["acme/api#8"]);
  });

  test("lists a list of URLs", () => {
    expect(
      commitClosingReferences([commit(`Fixes ${URL}/1, ${URL}/2`)], undefined)
        .references,
    ).toEqual(["acme/api#1", "acme/api#2"]);
  });

  test("lists a reference with a backslash before the hash", () => {
    expect(
      commitClosingReferences([commit("Fixes \\#35")], undefined).references,
    ).toEqual(["#35"]);
  });

  test("ignores a reference link that has no definition", () => {
    expect(
      commitClosingReferences([commit("Fixes [the issue][r]")], undefined)
        .references,
    ).toEqual([]);
  });

  test("ignores a link to something that is not an Issue", () => {
    expect(
      commitClosingReferences(
        [commit("Fixes [x](https://example.com/acme/api/issues/1)")],
        undefined,
      ).references,
    ).toEqual([]);
  });

  test.each([["ﬁxes #5"], ["Fixes\f#5"], ["Fixes\v#5"], ["Fixes\r#5"]])(
    "reads the ligature and the separators that GitHub accepts (%j)",
    (message) => {
      expect(
        commitClosingReferences([commit(message)], undefined).references,
      ).toEqual(["#5"]);
    },
  );

  test("ignores the continuation of a comma list on the next line", () => {
    expect(
      commitClosingReferences([commit("Closes #1\n, #2")], undefined)
        .references,
    ).toEqual(["#1"]);
  });

  test("ignores a reference after a line break", () => {
    expect(
      commitClosingReferences([commit("Fixes\n#30")], undefined).references,
    ).toEqual([]);
  });

  describe("the limits of the length", () => {
    const SHA = "b".repeat(40);

    test("reads a message up to the limit", () => {
      const message = `Fixes #1\n${"x".repeat(MESSAGE_READ_LIMIT - 9)}`;

      expect(commitClosingReferences([commit(message)], undefined)).toEqual({
        references: ["#1"],
        unread: [],
      });
    });

    test("does not read after the limit of a message, and tells the commit", () => {
      expect(
        commitClosingReferences(
          [commit(`${"x".repeat(MESSAGE_READ_LIMIT)}\nFixes #1`, SHA)],
          undefined,
        ),
      ).toEqual({ references: [], unread: [SHA] });
    });

    test("still reads the part before the limit of a message that is too long", () => {
      expect(
        commitClosingReferences(
          [commit(`Fixes #1\n${"x".repeat(MESSAGE_READ_LIMIT)}`, SHA)],
          undefined,
        ),
      ).toEqual({ references: ["#1"], unread: [SHA] });
    });

    test("stops reading when the messages together pass the total limit", () => {
      const messages = Array.from(
        { length: TOTAL_READ_LIMIT / MESSAGE_READ_LIMIT + 1 },
        (_, index) =>
          commit(
            `Fixes #${index + 1}\n${"x".repeat(MESSAGE_READ_LIMIT - 12)}`,
            String(index).repeat(40),
          ),
      );

      expect(commitClosingReferences(messages, undefined).unread).toEqual([
        "8".repeat(40),
      ]);
    });

    test.each([
      ["brackets", `Fixes ${"[".repeat(30_000)}`],
      ["an anchor", `Fixes <a ${"a=".repeat(30_000)}`],
      ["a link", `Fixes [${"a".repeat(30_000)}`],
      ["a URL", `Fixes https://github.com/${"a".repeat(30_000)}`],
      ["keywords", "fix ".repeat(15_000)],
    ])("reads %s in a short time", (_name, message) => {
      const started = performance.now();

      commitClosingReferences([commit(message)], undefined);

      expect(performance.now() - started).toBeLessThan(1000);
    });
  });
});
