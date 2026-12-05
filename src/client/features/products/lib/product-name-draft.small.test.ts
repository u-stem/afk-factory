import { describe, expect, test } from "bun:test";

import {
  followLoadedName,
  settleSavedName,
} from "@/client/features/products/lib/product-name-draft";

describe("followLoadedName", () => {
  test.each([
    ["renamed elsewhere", "日記"],
    ["the same name", "ブログ"],
  ])(
    "shows the loaded name while the field is untouched (%s)",
    (_case, loaded) => {
      const draft = { text: "ブログ", basis: "ブログ" };

      const next = followLoadedName(draft, loaded);

      expect(next.text).toBe(loaded);
    },
  );

  test.each([
    ["edited", "ブロ"],
    ["emptied", ""],
  ])("keeps what the person typed (%s)", (_case, text) => {
    const draft = { text, basis: "ブログ" };

    const next = followLoadedName(draft, "日記");

    expect(next.text).toBe(text);
  });

  test("remembers the loaded name as the new basis", () => {
    const draft = { text: "ブロ", basis: "ブログ" };

    const next = followLoadedName(draft, "日記");

    expect(next.basis).toBe("日記");
  });
});

describe("settleSavedName", () => {
  test("shows the saved name the server normalized", () => {
    const draft = { text: " 日記 ", basis: "日記" };

    const next = settleSavedName(draft, " 日記 ");

    expect(next.text).toBe("日記");
  });

  test("keeps what the person typed while the name was saving", () => {
    const draft = { text: "日記帳", basis: "日記" };

    const next = settleSavedName(draft, "日記");

    expect(next.text).toBe("日記帳");
  });
});
