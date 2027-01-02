import { describe, expect, test } from "bun:test";

import { fenceUntrusted } from "@/server/domain/untrusted-text";

import { factoryLength, longestOf, sampleNonce } from "./measure";
import { STANDARD_SAMPLE } from "./sample";

const { word, number, date } = STANDARD_SAMPLE;

const lengthOf = (text: string) => factoryLength(text, STANDARD_SAMPLE);

describe("factoryLength", () => {
  test("counts code points", () => {
    expect(lengthOf("直す😀")).toBe(3);
  });

  test.each([
    ["nothing", "", 0],
    ["pairs in a row", "😀😀", 2],
    ["a pair before a character", "😀a", 2],
    ["a lone first half at the end", "a\ud83d", 2],
    ["a lone first half before a pair", "\ud83d😀", 2],
    ["a lone second half", "\ude00a", 2],
  ])("counts %s as Array.from does", (_case, text, count) => {
    expect(lengthOf(text)).toBe(count);
    expect(Array.from(text)).toHaveLength(count);
  });

  test("leaves out what is inside the fences but counts the tags", () => {
    const { text } = fenceUntrusted(
      [
        { label: "title", text: "a title" },
        { label: "body", text: "line 1\n\nline 2" },
      ],
      sampleNonce,
    );

    expect(lengthOf(text)).toBe(
      "<title->\n</title->\n\n<body->\n</body->".length - 4,
    );
  });

  test("leaves out what is inside a fence whose name has a number", () => {
    const { text } = fenceUntrusted(
      [{ label: "note-2", text: "line 1\nline 2" }],
      sampleNonce,
    );

    expect(lengthOf(text)).toBe("<note-2->\n</note-2->".length - 2);
  });

  test("counts the note that the factory writes before a fence", () => {
    const part = { label: "body", text: "data" };
    const plain = fenceUntrusted([part], sampleNonce).text;
    const noted = fenceUntrusted([{ ...part, note: "注" }], sampleNonce).text;

    expect(lengthOf(noted) - lengthOf(plain)).toBe("注\n\n".length);
  });

  test("counts a sentence that only mentions a tag", () => {
    const tag = `<body-${sampleNonce()}>`;

    expect(
      lengthOf(`${tag} の中を読む。\n閉じは </body-${sampleNonce()}>`),
    ).toBe(Array.from("<body-> の中を読む。\n閉じは </body->").length);
  });

  test.each([
    ["a word", word],
    ["a number", String(number)],
    ["a number with one more", String(number + 1)],
    ["a time", date.toISOString()],
  ])("leaves out the sample values outside the fences (%s)", (_case, value) => {
    expect(lengthOf(`(${value})`)).toBe(2);
  });
});

describe("longestOf", () => {
  test("picks the candidate with the most text by the factory", () => {
    expect(
      longestOf(STANDARD_SAMPLE, [word.repeat(3), "直す", "直"], (one) => one),
    ).toBe("直す");
  });

  test("fails when there is nothing to pick from", () => {
    expect(() => longestOf(STANDARD_SAMPLE, [], String)).toThrow(
      "there is no candidate to measure",
    );
  });
});
