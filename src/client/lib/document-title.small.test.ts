import { describe, expect, test } from "bun:test";

import { formatDocumentTitle } from "@/client/lib/document-title";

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
