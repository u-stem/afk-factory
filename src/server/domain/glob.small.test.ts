import { describe, expect, test } from "bun:test";

import { matchesGlob } from "@/server/domain/glob";

describe("matchesGlob", () => {
  test.each([
    ["exact path", "secrets.txt", "secrets.txt"],
    ["star within a segment", "*.lock", "bun.lock"],
    ["star in the middle", "tsconfig*.json", "tsconfig.build.json"],
    ["double star across segments", "infra/**", "infra/prod/main.tf"],
    ["double star slash with no folder", "**/CLAUDE.md", "CLAUDE.md"],
    ["double star slash with folders", "**/CLAUDE.md", "a/b/CLAUDE.md"],
    ["double star in the middle", "src/**/*.sql", "src/db/v1/init.sql"],
  ])("matches (%s)", (_case, pattern, path) => {
    expect(matchesGlob(pattern, path)).toBe(true);
  });

  test.each([
    ["different path", "secrets.txt", "secrets.md"],
    ["star does not cross a slash", "*.lock", "sub/bun.lock"],
    ["only the whole path matches", "infra", "infra/main.tf"],
    ["dot is not a wildcard", "a.b", "axb"],
    ["regular expression characters are literal", "a+(b)", "aa(b)"],
    ["double star slash needs the name", "**/CLAUDE.md", "XCLAUDE.md"],
  ])("does not match (%s)", (_case, pattern, path) => {
    expect(matchesGlob(pattern, path)).toBe(false);
  });
});
