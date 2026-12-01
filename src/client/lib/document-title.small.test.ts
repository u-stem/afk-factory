import { describe, expect, test } from "bun:test";
import { formatDocumentTitle } from "@/client/lib/document-title";

describe("formatDocumentTitle", () => {
  test("puts the page name before the app name", () => {
    expect(formatDocumentTitle("設定")).toBe("設定 - AFK Factory");
  });

  test("shows only the app name without a page name", () => {
    expect(formatDocumentTitle()).toBe("AFK Factory");
  });
});
