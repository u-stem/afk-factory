import { describe, expect, test } from "bun:test";

import {
  lineViolations,
  MAX_LINE_LENGTH,
  MAX_SENTENCES_PER_LINE,
} from "./line-length";

const atLimit = "あ".repeat(MAX_LINE_LENGTH);
const overLimit = "あ".repeat(MAX_LINE_LENGTH + 1);

describe("lineViolations", () => {
  test("accepts a short line with one sentence", () => {
    expect(lineViolations("短い文である。")).toEqual([]);
  });

  test("accepts a line of exactly the maximum length", () => {
    expect(lineViolations(atLimit)).toEqual([]);
  });

  test("reports a line one character over the maximum length", () => {
    expect(lineViolations(overLimit)).toEqual([
      { line: 1, length: MAX_LINE_LENGTH + 1, sentences: 1 },
    ]);
  });

  test("counts code points, not UTF-16 units", () => {
    expect(lineViolations("𠮷".repeat(MAX_LINE_LENGTH))).toEqual([]);
  });

  test("numbers lines from 1", () => {
    expect(lineViolations(`短い\n\n${overLimit}`)).toEqual([
      { line: 3, length: MAX_LINE_LENGTH + 1, sentences: 1 },
    ]);
  });

  test.each([
    ["dash", "- "],
    ["asterisk", "* "],
    ["plus", "+ "],
    ["number", "12. "],
    ["parenthesized number", "3) "],
    ["nested dash", "    - "],
  ])("does not count the list marker (%s)", (_case, marker) => {
    expect(lineViolations(`${marker}${atLimit}`)).toEqual([]);
  });

  test("does not count the indentation of a plain line", () => {
    expect(lineViolations(`   ${atLimit}`)).toEqual([]);
  });

  test("checks a heading", () => {
    expect(lineViolations(`## ${overLimit}`)).toEqual([
      { line: 1, length: MAX_LINE_LENGTH + 4, sentences: 1 },
    ]);
  });

  test("counts only the text of a link", () => {
    const url = "https://example.com/" + "a".repeat(100);

    expect(lineViolations(`${atLimit.slice(4)}[リンク](${url})`)).toEqual([]);
  });

  test("counts only the alt text of an image", () => {
    expect(lineViolations(`${atLimit.slice(2)}![図](../a.webp)`)).toEqual([]);
  });

  test.each([
    ["link", `[${overLimit}](./a.md)`],
    ["image", `![${overLimit}](./a.webp)`],
    ["URL", `https://example.com/${"a".repeat(100)}`],
    ["URL in angle brackets", `<https://example.com/${"a".repeat(100)}>`],
    ["link in a list", `- [${overLimit}](./a.md)`],
    ["HTML image", `<img src="./a.webp" alt="${overLimit}" width="390">`],
    ["inline code", `\`GET /${"a".repeat(100)}\``],
    ["inline code in a list", `  - \`GET /${"a".repeat(100)}\``],
  ])("skips a line that is only a %s", (_case, line) => {
    expect(lineViolations(line)).toEqual([]);
  });

  test("checks inline code followed by text", () => {
    expect(lineViolations(`\`${atLimit}\`の説明`)).toEqual([
      { line: 1, length: MAX_LINE_LENGTH + 5, sentences: 1 },
    ]);
  });

  test("checks a link followed by text", () => {
    expect(lineViolations(`[${overLimit}](./a.md)の説明`)).toEqual([
      { line: 1, length: MAX_LINE_LENGTH + 4, sentences: 1 },
    ]);
  });

  test("skips a table row", () => {
    expect(lineViolations(`| ${overLimit} | b |`)).toEqual([]);
  });

  test("skips a fenced code block", () => {
    expect(
      lineViolations(`\`\`\`\n${overLimit}。${overLimit}。\n\`\`\``),
    ).toEqual([]);
  });

  test("skips a one-line HTML comment", () => {
    expect(lineViolations(`<!-- ${overLimit} -->`)).toEqual([]);
  });

  test("skips a multi-line HTML comment", () => {
    expect(lineViolations(`<!--\n${overLimit}\n-->`)).toEqual([]);
  });

  test("keeps line numbers after a multi-line HTML comment", () => {
    expect(lineViolations(`<!--\nx\n-->\n${overLimit}`)).toEqual([
      { line: 4, length: MAX_LINE_LENGTH + 1, sentences: 1 },
    ]);
  });

  test("does not take a comment start inside inline code for a comment", () => {
    expect(lineViolations(`\`<!--\`\n${overLimit}\n-->`)).toEqual([
      { line: 2, length: MAX_LINE_LENGTH + 1, sentences: 1 },
    ]);
  });

  test("checks the text around an HTML comment", () => {
    expect(lineViolations(`${overLimit}<!-- メモ -->`)).toEqual([
      { line: 1, length: MAX_LINE_LENGTH + 1, sentences: 1 },
    ]);
  });

  test("reports a line with more sentences than allowed", () => {
    expect(lineViolations("一つ目である。二つ目である。")).toEqual([
      { line: 1, length: 14, sentences: MAX_SENTENCES_PER_LINE + 1 },
    ]);
  });

  test("reports a sentence that follows a full stop without its own", () => {
    expect(lineViolations("一つ目である。二つ目である")).toEqual([
      { line: 1, length: 13, sentences: MAX_SENTENCES_PER_LINE + 1 },
    ]);
  });

  test("accepts a line whose only full stop ends it", () => {
    expect(lineViolations("一文である。")).toEqual([]);
  });

  test("does not count a closing bracket after the last full stop", () => {
    expect(lineViolations("（一文である。）")).toEqual([]);
  });

  test("counts a full stop inside parentheses that is followed by text", () => {
    expect(lineViolations("一つ目（補足である。続きである）")).toEqual([
      { line: 1, length: 16, sentences: MAX_SENTENCES_PER_LINE + 1 },
    ]);
  });

  test("accepts a line made only of a quotation", () => {
    expect(lineViolations("「保存しました。」")).toEqual([]);
  });

  test("does not count a full stop inside a quotation mark pair", () => {
    expect(lineViolations("「保存しました。」と出る。")).toEqual([]);
  });

  test("does not count a full stop inside nested quotation marks", () => {
    expect(
      lineViolations("「「確かめ直す」を押してください。」にする。"),
    ).toEqual([]);
  });

  test("does not count a full stop inside inline code", () => {
    expect(lineViolations("`a。b` を使う。")).toEqual([]);
  });

  test("does not count a full stop inside inline code with double backticks", () => {
    expect(lineViolations("``a。b`` を使う。")).toEqual([]);
  });

  test("counts a full stop outside the quotation marks", () => {
    expect(lineViolations("「はい」と出る。「いいえ」と出る。")).toEqual([
      { line: 1, length: 17, sentences: 2 },
    ]);
  });

  test("allows one sentence per line", () => {
    expect(MAX_SENTENCES_PER_LINE).toBe(1);
  });

  test("allows lines of 80 characters", () => {
    expect(MAX_LINE_LENGTH).toBe(80);
  });

  test("reports both limits for one line", () => {
    expect(lineViolations(`${atLimit}。${atLimit}。`)).toEqual([
      {
        line: 1,
        length: MAX_LINE_LENGTH * 2 + 2,
        sentences: 2,
      },
    ]);
  });
});
