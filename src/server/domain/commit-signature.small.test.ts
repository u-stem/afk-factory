import { describe, expect, test } from "bun:test";

import {
  checkCommitSignature,
  COMMIT_TRAILER,
  commitSignatureOf,
  countHumanCommits,
  hasAnyCommitSignature,
  hasCommitSignature,
  hasMalformedCoAuthor,
  normalizeCommitSignature,
  UNRECORDED_COMMIT_TRAILER,
} from "@/server/domain/commit-signature";

const FIELD = "commitSignature";

type Reason =
  | { readonly code: "required" | "invalid_value" }
  | {
      readonly code: "line_too_long" | "too_many_lines";
      readonly max: number;
    };

function lines(count: number): string {
  return Array.from({ length: count }, (_, index) => `Line ${index}`).join(
    "\n",
  );
}

const SIGNED = `feat: add search\n\n${COMMIT_TRAILER}`;

describe("COMMIT_TRAILER", () => {
  test("names the factory as the co-author", () => {
    expect(COMMIT_TRAILER).toBe(
      "Co-Authored-By: afktory <375400908+afktory@users.noreply.github.com>",
    );
  });
});

describe("hasCommitSignature with the default signature", () => {
  test.each([
    ["the trailer as the last line", SIGNED, true],
    [
      "the trailer among other trailers",
      `${SIGNED}\nSigned-off-by: A <a@example.com>`,
      true,
    ],
    ["no trailer", "feat: add search", false],
    ["the trailer inside a line", `feat: add ${COMMIT_TRAILER}`, false],
    [
      "the line that named Claude",
      "feat: add search\n\nCo-Authored-By: Claude <noreply@anthropic.com>",
      false,
    ],
  ])(
    "says whether the message has the trailer line (%s)",
    (_case, message, expected) => {
      expect(hasCommitSignature(message, COMMIT_TRAILER)).toBe(expected);
    },
  );
});

describe("countHumanCommits", () => {
  test.each([
    ["only the agent's commits", [{ parentCount: 1, message: SIGNED }], 0],
    [
      "a commit without the trailer",
      [
        { parentCount: 1, message: SIGNED },
        { parentCount: 1, message: "fix: tweak the copy" },
      ],
      1,
    ],
    [
      "a merge to update the branch",
      [{ parentCount: 2, message: "Merge branch 'main' into fix/afk-3" }],
      0,
    ],
    [
      "the merge commit that the factory pushed for a conflict resolution, after the commits of the agent",
      [
        { parentCount: 1, message: SIGNED },
        { parentCount: 2, message: "Merge branch 'main' into fix/afk-3" },
      ],
      0,
    ],
    ["no commits", [], 0],
  ] as const)(
    "counts the commits a person added (%s)",
    (_case, commits, expected) => {
      expect(countHumanCommits(commits, [COMMIT_TRAILER])).toBe(expected);
    },
  );

  const CHANGED = "Made by the factory\n\nReviewed-by: A";

  test("counts no commit with a signature from before or after a change of the setting", () => {
    expect(
      countHumanCommits(
        [
          { parentCount: 1, message: SIGNED },
          { parentCount: 1, message: `fix: a\n\n${CHANGED}` },
        ],
        [CHANGED, COMMIT_TRAILER],
      ),
    ).toBe(0);
  });

  test("counts a commit that has only a part of a signature", () => {
    expect(
      countHumanCommits(
        [{ parentCount: 1, message: "fix: a\n\nMade by the factory" }],
        [CHANGED, COMMIT_TRAILER],
      ),
    ).toBe(1);
  });
});

describe("hasAnyCommitSignature", () => {
  test.each([
    ["one of them", ["By: B", COMMIT_TRAILER], true],
    ["none of them", ["By: B", "By: C"], false],
    ["no signature to look for", [], false],
  ])("looks for each signature (%s)", (_case, signatures, expected) => {
    expect(hasAnyCommitSignature(SIGNED, signatures)).toBe(expected);
  });
});

describe("normalizeCommitSignature", () => {
  test.each([
    ["CRLF and CR", "a\r\nb\rc", "a\nb\nc"],
    ["spaces at the end of a line", "a  \nb ", "a\nb"],
    ["full-width spaces at the end of a line", "a\u3000\nb", "a\nb"],
    ["empty lines around the text", "\n \n\na\n\n \n", "a"],
    ["empty lines in a row", "a\n\n \n\nb", "a\n\nb"],
    ["one empty line between paragraphs", "a\n\nb", "a\n\nb"],
    ["spaces at the start of a line", "  a\n  b", "  a\n  b"],
    ["only spaces", " \n\n ", ""],
  ])("tidies the text (%s)", (_case, text, expected) => {
    expect(normalizeCommitSignature(text)).toBe(expected);
  });

  test.each(["\n a \r\n\r\n\r\n b\r\r\r", "a\n\n\n\nb\n\n", ""])(
    "gives the same text the second time (%j)",
    (text) => {
      const once = normalizeCommitSignature(text);

      expect(normalizeCommitSignature(once)).toBe(once);
    },
  );
});

describe("checkCommitSignature", () => {
  test.each([
    ["the default", COMMIT_TRAILER, COMMIT_TRAILER],
    ["a line of 100 characters", "x".repeat(100), "x".repeat(100)],
    [
      "100 characters before the spaces at the end",
      `${"x".repeat(100)}  `,
      "x".repeat(100),
    ],
    ["10 lines", lines(10), lines(10)],
    [
      "10 lines before the empty lines at the end",
      `${lines(10)}\n\n`,
      lines(10),
    ],
    [
      "a line that starts with #",
      "# made by the factory",
      "# made by the factory",
    ],
    ["CRLF", "a\r\nb\r\n", "a\nb"],
    ["text that is not ASCII", "作成: 工場 😀", "作成: 工場 😀"],
    ["a closing word with no reference", "Fixes the build", "Fixes the build"],
    ["a reference with no closing word", "See #12", "See #12"],
    ["a closing word on the line above", "Closes\n#12", "Closes\n#12"],
  ])("accepts and tidies the signature (%s)", (_case, input, value) => {
    expect(checkCommitSignature(input, FIELD)).toEqual({ ok: true, value });
  });

  test.each<[string, unknown, Reason]>([
    ["empty", "", { code: "required" }],
    ["only spaces and line breaks", " \r\n\u3000\n", { code: "required" }],
    ["only tabs", "\t\t", { code: "required" }],
    ["not a string", 1, { code: "invalid_value" }],
    ["null", null, { code: "invalid_value" }],
    [
      "a line of 101 characters",
      `a\n${"x".repeat(101)}`,
      { code: "line_too_long", max: 100 },
    ],
    [
      "a line of 51 characters that take two units each",
      "😀".repeat(51),
      { code: "line_too_long", max: 100 },
    ],
    ["11 lines", lines(11), { code: "too_many_lines", max: 10 }],
    [
      "10 lines and an empty line between them",
      `${lines(9)}\n\nLast`,
      { code: "too_many_lines", max: 10 },
    ],
  ])("refuses the signature (%s)", (_case, input, error) => {
    expect(checkCommitSignature(input, FIELD)).toEqual({
      ok: false,
      errors: [{ field: FIELD, ...error }],
    });
  });

  test.each([
    ["a tab", "a\tb"],
    ["a tab at the end of a line", "a\t\nb"],
    ["an escape", "a\u001b[31mb"],
    ["a null character", "a\0b"],
    ["a vertical tab at the end", "a\v"],
    ["a line separator", "a\u2028b"],
    ["a paragraph separator at the end", "a\u2029"],
    ["a zero-width space", "a\u200bb"],
    ["only a zero-width space", "\u200b"],
    ["a byte order mark at the end", "a\ufeff"],
    ["a mark that reverses the text", "a\u202eb"],
    ["a variation selector", "❤\ufe0f"],
    ["a braille blank", "a\u2800b"],
    ["half of a surrogate pair", "a\ud83d"],
  ])("refuses a character that cannot be used (%s)", (_case, input) => {
    expect(checkCommitSignature(input, FIELD)).toEqual({
      ok: false,
      errors: [{ field: FIELD, code: "unusable_character" }],
    });
  });

  test.each(
    ["Closes", "fixes", "RESOLVED"].flatMap((word) =>
      [
        "#12",
        "acme/web#12",
        "GH-12",
        "gh-12",
        "https://github.com/acme/web/issues/12",
      ].flatMap((reference) => [
        `${word} ${reference}`,
        `Made by the factory\n${word}: ${reference}`,
      ]),
    ),
  )("refuses a closing word before a reference (%j)", (input) => {
    expect(checkCommitSignature(input, FIELD)).toEqual({
      ok: false,
      errors: [{ field: FIELD, code: "closing_reference" }],
    });
  });

  test("returns every reason at once", () => {
    const input = `Fixes #12\n\t${"x".repeat(101)}\n${lines(9)}`;

    expect(checkCommitSignature(input, FIELD)).toEqual({
      ok: false,
      errors: [
        { field: FIELD, code: "unusable_character" },
        { field: FIELD, code: "line_too_long", max: 100 },
        { field: FIELD, code: "too_many_lines", max: 10 },
        { field: FIELD, code: "closing_reference" },
      ],
    });
  });
});

describe("hasMalformedCoAuthor", () => {
  test.each([
    ["the default", COMMIT_TRAILER],
    ["the line of the former name", UNRECORDED_COMMIT_TRAILER],
    ["a name of several words", "Co-Authored-By: A B C <a@example.com>"],
    ["a lower case key", "co-authored-by: A <a@example.com>"],
    ["no co-author", "Made by the factory\n\nReviewed-by: a@example.com"],
    ["the words in a sentence", "The Co-Authored-By: line is below"],
  ])("is false for %s", (_case, signature) => {
    expect(hasMalformedCoAuthor(signature)).toBe(false);
  });

  test.each([
    ["no brackets", "Co-Authored-By: A 1+a@users.noreply.github.com"],
    ["no closing bracket", "Co-Authored-By: A <a@example.com"],
    ["no name", "Co-Authored-By: <a@example.com>"],
    ["no address", "Co-Authored-By: A"],
    ["nothing", "Co-Authored-By:"],
    ["no at sign", "Co-Authored-By: A <example.com>"],
    ["text after the address", "Co-Authored-By: A <a@example.com> B"],
    ["a lower case key", "co-authored-by: A a@example.com"],
    ["a space before the key", " Co-Authored-By: A a@example.com"],
    ["a space before the colon", "Co-Authored-By : A a@example.com"],
    ["one of several lines", `${COMMIT_TRAILER}\nCo-Authored-By: A`],
  ])("is true for %s", (_case, signature) => {
    expect(hasMalformedCoAuthor(signature)).toBe(true);
  });
});

describe("hasCommitSignature", () => {
  const SIGNATURE = "Made by the factory\n\nReviewed-by: A";

  test.each([
    ["the signature at the end", `feat: a\n\n${SIGNATURE}\n`, true],
    [
      "no empty line between the paragraphs",
      "feat: a\n\nMade by the factory\nReviewed-by: A",
      true,
    ],
    [
      "more empty lines between the paragraphs",
      "feat: a\n\nMade by the factory\n\n\nReviewed-by: A",
      true,
    ],
    ["lines after the signature", `feat: a\n\n${SIGNATURE}\nX: y`, true],
    [
      "the first line twice",
      `feat: a\n\nMade by the factory\n${SIGNATURE}`,
      true,
    ],
    ["only the first line", "feat: a\n\nMade by the factory", false],
    [
      "the other order",
      "feat: a\n\nReviewed-by: A\nMade by the factory",
      false,
    ],
    [
      "a line between them",
      "feat: a\n\nMade by the factory\nX: y\nReviewed-by: A",
      false,
    ],
    ["a part of a line", `feat: a\n\n${SIGNATURE} B`, false],
    ["no signature", "feat: a", false],
  ])("compares the lines (%s)", (_case, message, expected) => {
    expect(hasCommitSignature(message, SIGNATURE)).toBe(expected);
  });

  // macOS の git だけが文字を直すので、Linux の CI でも確かめられるよう、直した後の文を直に渡す。
  test.each([
    ["a composed message", "か\u3099工場", "\u304c工場", true],
    ["a decomposed message", "\u304c工場", "か\u3099工場", true],
    ["the letter without the mark", "か\u3099工場", "か工場", false],
  ])(
    "compares a letter and its mark as one letter (%s)",
    (_case, signature, line, expected) => {
      expect(hasCommitSignature(`feat: a\n\n${line}`, signature)).toBe(
        expected,
      );
    },
  );

  test("finds no empty signature in a message", () => {
    expect(hasCommitSignature("feat: a", "")).toBe(false);
  });
});

describe("commitSignatureOf", () => {
  test.each([
    ["the recorded one", { commitSignature: "By: me" }, "By: me"],
    [
      "the line of the former name for null",
      { commitSignature: null },
      "Co-Authored-By: afk-factory <noreply@afk-factory.invalid>",
    ],
    [
      "the line of the former name for a run without the field",
      {},
      "Co-Authored-By: afk-factory <noreply@afk-factory.invalid>",
    ],
  ])("returns the signature of the run (%s)", (_case, run, expected) => {
    expect(commitSignatureOf(run)).toBe(expected);
  });
});
