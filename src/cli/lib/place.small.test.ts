import { describe, expect, test } from "bun:test";

import { homeRelative } from "@/cli/lib/place";

const HOME = "/Users/example";

describe("homeRelative", () => {
  test("shortens a path under the home", () => {
    expect(homeRelative(`${HOME}/.local/bin/afktory`, HOME)).toBe(
      "~/.local/bin/afktory",
    );
  });

  test("shortens the home itself", () => {
    expect(homeRelative(HOME, HOME)).toBe("~");
  });

  test("keeps a path outside the home", () => {
    expect(homeRelative("/opt/afk", HOME)).toBe("/opt/afk");
  });

  test("keeps a path that only starts with the same letters", () => {
    expect(homeRelative(`${HOME}-other/a`, HOME)).toBe(`${HOME}-other/a`);
  });

  test.each(["", "/"])("keeps every path when the home is %j", (home) => {
    expect(homeRelative("/a/b", home)).toBe("/a/b");
  });
});
