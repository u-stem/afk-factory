import { describe, expect, test } from "bun:test";

import { followLoadedText, settleSavedText } from "@/client/lib/text-draft";

describe("followLoadedText", () => {
  test.each([
    ["renamed elsewhere", "日記"],
    ["the same name", "ブログ"],
  ])(
    "shows the loaded value while the field is untouched (%s)",
    (_case, loaded) => {
      const draft = { text: "ブログ", basis: "ブログ" };

      const next = followLoadedText(draft, loaded);

      expect(next.text).toBe(loaded);
    },
  );

  test.each([
    ["edited", "ブロ"],
    ["emptied", ""],
  ])("keeps what the person typed (%s)", (_case, text) => {
    const draft = { text, basis: "ブログ" };

    const next = followLoadedText(draft, "日記");

    expect(next.text).toBe(text);
  });

  test("remembers the loaded value as the new basis", () => {
    const draft = { text: "ブロ", basis: "ブログ" };

    const next = followLoadedText(draft, "日記");

    expect(next.basis).toBe("日記");
  });
});

describe("settleSavedText", () => {
  test("shows the saved value the server normalized", () => {
    const draft = { text: " 日記 ", basis: "日記" };

    const next = settleSavedText(draft, " 日記 ");

    expect(next.text).toBe("日記");
  });

  test("keeps what the person typed while the value was saving", () => {
    const draft = { text: "日記帳", basis: "日記" };

    const next = settleSavedText(draft, "日記");

    expect(next.text).toBe("日記帳");
  });
});
