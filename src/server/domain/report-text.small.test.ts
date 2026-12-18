import { describe, expect, test } from "bun:test";

import { unescapeLineBreaks } from "@/server/domain/report-text";

describe("unescapeLineBreaks", () => {
  test("turns escaped line breaks into real ones when the text has none", () => {
    expect(unescapeLineBreaks(String.raw`First.\n\nSecond.`)).toBe(
      "First.\n\nSecond.",
    );
  });

  test("turns an escaped carriage return and line break into one line break", () => {
    expect(unescapeLineBreaks(String.raw`First.\r\nSecond.`)).toBe(
      "First.\nSecond.",
    );
  });

  test("leaves the text alone when it already has a real line break", () => {
    const text = String.raw`First.\nSecond.` + "\nThird.";

    expect(unescapeLineBreaks(text)).toBe(text);
  });

  test("leaves an escape inside an inline code span alone", () => {
    const text = String.raw`Splits on ` + "`\\n`" + String.raw` only.`;

    expect(unescapeLineBreaks(text)).toBe(text);
  });

  test("turns only the escapes outside the code span", () => {
    expect(
      unescapeLineBreaks(String.raw`Uses ` + "`\\n`" + String.raw`.\n\nNext.`),
    ).toBe("Uses `\\n`.\n\nNext.");
  });

  test("leaves a text without a backslash alone", () => {
    expect(unescapeLineBreaks("Plain text.")).toBe("Plain text.");
  });

  test("leaves an escaped backslash followed by n alone", () => {
    const text = String.raw`Prints \\n as is.`;

    expect(unescapeLineBreaks(text)).toBe(text);
  });

  test("turns the escapes inside a fenced block of three backticks", () => {
    const text =
      String.raw`Intro.\n\n` +
      "```ts" +
      String.raw`\nconst a = 1;\n` +
      "```" +
      String.raw`\n\nAfter.`;

    expect(unescapeLineBreaks(text)).toBe(
      "Intro.\n\n```ts\nconst a = 1;\n```\n\nAfter.",
    );
  });

  test("leaves an escape inside a code span of two backticks alone", () => {
    const text = String.raw`Splits on ` + "``a`\\n`` " + "only.";

    expect(unescapeLineBreaks(text)).toBe(text);
  });
});
