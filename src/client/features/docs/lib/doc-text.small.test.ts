import { describe, expect, test } from "bun:test";

import { headingAnchor, parseDocText } from "./doc-text";

const SOURCE = [
  "# CLI を使う",
  "",
  "端末から操作します。",
  "",
  "## `afkctl` を入れる",
  "",
  "本文です。",
  "",
  "```bash",
  "## not a heading",
  "```",
  "",
  "### 確かめる",
  "",
].join("\n");

describe("headingAnchor", () => {
  test.each([
    ["入れ方", "入れ方"],
    ["`afkctl` を入れる", "afkctl-を入れる"],
    ["Set Up", "set-up"],
    ["始まらないときは？", "始まらないときは"],
  ])("names %p as GitHub does", (heading, anchor) => {
    expect(headingAnchor(heading)).toBe(anchor);
  });
});

describe("parseDocText", () => {
  test("reads the title from the first heading", () => {
    expect(parseDocText(SOURCE).title).toBe("CLI を使う");
  });

  test("reads the paragraph under the title as the lead", () => {
    expect(parseDocText(SOURCE).lead).toBe("端末から操作します。");
  });

  test("leaves the title and the lead out of the body", () => {
    expect(parseDocText(SOURCE).body.startsWith("## `afkctl` を入れる")).toBe(
      true,
    );
  });

  test("lists the second and third level headings, but not the lines of a code block", () => {
    expect(parseDocText(SOURCE).headings).toEqual([
      { id: "afkctl-を入れる", text: "afkctl を入れる", level: 2 },
      { id: "確かめる", text: "確かめる", level: 3 },
    ]);
  });

  test("throws when the text does not start with a title and a lead", () => {
    expect(() => parseDocText("本文だけ\n")).toThrow(
      "A guide page must start with a title and one line of lead",
    );
  });
});
