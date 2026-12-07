import { describe, expect, test } from "bun:test";

import { parseDocsMode } from "./docs-mode";

describe("parseDocsMode", () => {
  test("returns update for --update-docs", () => {
    expect(parseDocsMode({ "update-docs": true })).toBe("update");
  });

  test("returns check for --check-docs", () => {
    expect(parseDocsMode({ "check-docs": true })).toBe("check");
  });

  test("returns nothing when neither flag is given", () => {
    expect(parseDocsMode({ theme: "dark" })).toBeUndefined();
  });

  test("rejects both flags together", () => {
    expect(() =>
      parseDocsMode({ "update-docs": true, "check-docs": true }),
    ).toThrow("--update-docs and --check-docs cannot be used together");
  });

  test.each([
    ["path", "/settings"],
    ["theme", "dark"],
    ["accent", "yellow"],
    ["width", "390"],
    ["compare", ".ui-check/base"],
  ])("rejects --update-docs with --%s", (option, value) => {
    expect(() =>
      parseDocsMode({ "update-docs": true, [option]: value }),
    ).toThrow(`--update-docs cannot be combined with --${option}`);
  });

  test("rejects --check-docs with a narrowing option", () => {
    expect(() => parseDocsMode({ "check-docs": true, theme: "dark" })).toThrow(
      "--check-docs cannot be combined with --theme",
    );
  });

  test("names every narrowing option that was given", () => {
    expect(() =>
      parseDocsMode({ "update-docs": true, theme: "dark", width: "390" }),
    ).toThrow("--theme, --width");
  });
});
