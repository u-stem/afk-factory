import { describe, expect, test } from "bun:test";

import {
  dropInstructionNotes,
  removeInstructionNotes,
} from "@/server/infrastructure/agent/instruction-notes";

function remove(text: string): string {
  return removeInstructionNotes(text, "rules.md");
}

describe("dropInstructionNotes", () => {
  test.each([
    ["takes out a reason", "<!-- 理由: x -->\n\na\n", "a\n"],
    [
      "keeps a reason that is not closed",
      "<!-- 理由: x\na\n",
      "<!-- 理由: x\na\n",
    ],
  ])("%s", (_name, text, passed) => {
    expect(dropInstructionNotes(text)).toBe(passed);
  });
});

describe("removeInstructionNotes", () => {
  test.each([
    ["a note on one line", "- a\n<!-- 理由: x -->\n- b\n", "- a\n- b\n"],
    [
      "a note over several lines",
      "- a\n<!--\n理由: x\n消してよい条件: y\n-->\n- b\n",
      "- a\n- b\n",
    ],
    ["an indented note", "- a\n  <!-- 理由: x -->\n  - b\n", "- a\n  - b\n"],
    ["a note without spaces", "- a\n<!--理由:x-->\n- b\n", "- a\n- b\n"],
    ["a note with CRLF", "- a\r\n<!-- 理由: x -->\r\n- b", "- a\r\n- b"],
    ["a note at the end of the text", "- a\n<!-- 理由: x -->", "- a\n"],
    [
      "a note after an instruction",
      "- a <!-- 理由: x -->\n- b\n",
      "- a\n- b\n",
    ],
    [
      "a note before an instruction and another comment",
      "<!-- 理由: x --> a\n<!-- 書く -->\n",
      " a\n<!-- 書く -->\n",
    ],
    [
      "every note",
      "<!-- 理由: x -->\n- a\n\n<!-- 理由: y -->\n- b\n",
      "- a\n\n- b\n",
    ],
    [
      "a note between blank lines",
      "- a\n\n<!--\n理由: x\n-->\n\n- b\n",
      "- a\n\n- b\n",
    ],
    [
      "a note between blank lines with CRLF",
      "- a\r\n\r\n<!-- 理由: x -->\r\n\r\n- b\r\n",
      "- a\r\n\r\n- b\r\n",
    ],
    [
      "a note before a blank line at the start of the text",
      "<!-- 理由: x -->\n\n## a\n",
      "## a\n",
    ],
    [
      "notes in a row between blank lines",
      "a\n\n<!-- 理由: x -->\n<!-- 理由: y -->\n\n<!-- 理由: z -->\n\nb\n",
      "a\n\nb\n",
    ],
    [
      "a note right after a paragraph",
      "a\n<!-- 理由: x -->\n\nb\n",
      "a\n\nb\n",
    ],
    [
      "a note right after a paragraph with CRLF",
      "a\r\n<!-- 理由: x -->\r\n\r\nb\r\n",
      "a\r\n\r\nb\r\n",
    ],
  ])("removes %s and keeps the other lines", (_, text, expected) => {
    expect(remove(text)).toBe(expected);
  });

  test.each([
    ["no comment", "- 理由: x\n\n- b  \n"],
    ["a comment that is an instruction", "<!-- 1〜2文で。理由: も添える -->\n"],
    ["a comment over several lines", "<!--\n書く。\n理由: x\n-->\n"],
    ["a comment that is not closed", "- a\n<!-- 書く\n"],
  ])("changes nothing in a text with %s", (_, text) => {
    expect(remove(text)).toBe(text);
  });

  test.each([
    ["at the end of the text", "- a\n<!-- 理由: x\n- b\n"],
    ["before another comment", "<!-- 理由: x\n- a\n<!-- 書く -->\n"],
    ["before another note", "<!-- 理由: x\n- a\n<!-- 理由: y -->\n"],
  ])("throws on a note that is not closed %s", (_, text) => {
    expect(() => remove(text)).toThrow(
      'rules.md: a comment that starts with "理由:" is not closed',
    );
  });

  test.each([
    ["a full-width colon", "- a\n<!-- 理由：x -->\n"],
    ["a space before the colon", "- a\n<!-- 理由 : x -->\n"],
    [
      "the condition before the reason",
      "<!--\n消してよい条件: y\n理由: x\n-->\n- a\n",
    ],
    [
      "the condition in a comment of its own",
      "<!-- 理由: x -->\n<!-- 消してよい条件: y -->\n- a\n",
    ],
  ])("throws on a note written with %s", (_, text) => {
    expect(() => remove(text)).toThrow(
      'rules.md: a comment with a reason or a condition for removal must start with "理由:"',
    );
  });
});
