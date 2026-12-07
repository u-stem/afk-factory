import { describe, expect, test } from "bun:test";

import { CliError } from "@/cli/errors";
import { openerFor, openUrl } from "@/cli/opener";

describe("openerFor", () => {
  test.each([
    ["macOS, by its absolute path", "darwin", "/usr/bin/open"],
    ["Linux, by its name", "linux", "xdg-open"],
    ["Windows, which has none", "win32", undefined],
  ])("chooses the opener for %s", (_case, platform, expected) => {
    expect(openerFor(platform)).toBe(expected);
  });
});

describe("openUrl", () => {
  test("does not open on an OS that has no way to open", async () => {
    const result = await openUrl("http://127.0.0.1:23500", {
      platform: "win32",
      env: {},
    });

    expect(result).toEqual({ kind: "unsupported", platform: "win32" });
  });

  test.each([
    ["another host", "http://example.com/items/1"],
    ["a secure scheme", "https://127.0.0.1:23500"],
    ["a file", "file:///etc/passwd"],
    ["not a URL", "--help"],
  ])("refuses a URL that is not on this Mac (%s)", async (_case, url) => {
    const error = await openUrl(url, { platform: "darwin", env: {} }).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(CliError);
  });
});
