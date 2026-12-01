import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { APP_NAME, formatDocumentTitle } from "@/client/lib/document-title";

describe("formatDocumentTitle", () => {
  test("puts the page name before the app name", () => {
    expect(formatDocumentTitle("設定")).toBe("設定 - AFK Factory");
  });

  test("shows only the app name without a page name", () => {
    expect(formatDocumentTitle()).toBe("AFK Factory");
  });
});

describe("APP_NAME", () => {
  test("matches the title in index.html", async () => {
    const html = await Bun.file(
      join(import.meta.dir, "..", "index.html"),
    ).text();
    expect(html).toContain(`<title>${APP_NAME}</title>`);
  });
});
