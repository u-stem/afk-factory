import { describe, expect, test } from "bun:test";

import {
  AWAY_DOCUMENT_TITLE,
  documentTitleOf,
  formatDocumentTitle,
} from "@/client/lib/document-title";

describe("formatDocumentTitle", () => {
  test.each([
    ["Japanese name", "設定", "設定 - AFK Factory"],
    ["ASCII name", "Settings", "Settings - AFK Factory"],
  ])(
    "puts the page name before the app name (%s)",
    (_name, pageTitle, expected) => {
      expect(formatDocumentTitle(pageTitle)).toBe(expected);
    },
  );
});

describe("documentTitleOf", () => {
  test("names the page when nobody is away", () => {
    expect(documentTitleOf("設定", false)).toBe("設定 - AFK Factory");
  });

  test("names the away instead of the page while the veil is shown", () => {
    expect(documentTitleOf("設定", true)).toBe(AWAY_DOCUMENT_TITLE);
  });

  test("puts the app name after the away", () => {
    expect(AWAY_DOCUMENT_TITLE).toBe("離席中 - AFK Factory");
  });
});
