import { describe, expect, test } from "bun:test";

import { isShipped } from "./shipped";

describe("isShipped", () => {
  test.each([
    "src/server/main.ts",
    "src/client/index.html",
    "bin/afktory",
    "setup",
    "package.json",
    "bun.lock",
    "bunfig.toml",
    "mise.toml",
    "tools/build/highlight-plugin.ts",
    "templates/product-extension/settings.json",
    "docs/guide/setup.md",
    "docs/reference/cli.md",
    "docs/factory/pipeline.md",
    "LICENSE",
  ])("is true for what the service uses (%s)", (path) => {
    expect(isShipped(path)).toBe(true);
  });

  test.each([
    "README.md",
    "ACCESSIBILITY.md",
    "CLAUDE.md",
    "docs/README.md",
    "docs/development/release.md",
    "docs/ui/detail.md",
    "e2e/routes.e2e.ts",
    "tools/release/main.ts",
    ".github/workflows/ci.yml",
    ".afktory/config.json",
    "knip.json",
    "knip.production.json",
    "src/server/main.small.test.ts",
    "src/client/app/app.medium.test.tsx",
    "src/server/infrastructure/db/store.test-support.ts",
    "tools/build/highlight-plugin.small.test.ts",
  ])("is false for what only the development uses (%s)", (path) => {
    expect(isShipped(path)).toBe(false);
  });

  test.each([
    "a-new-file.md",
    "a-new-folder/a.ts",
    "docs/a-new-folder/a.md",
    "src/README.md",
    "src/server/contest.ts",
    "toolshed/a.ts",
  ])("is true for a place it does not know (%s)", (path) => {
    expect(isShipped(path)).toBe(true);
  });
});
