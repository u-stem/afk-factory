import { describe, expect, test } from "bun:test";

import { codeKindOf } from "@/server/domain/code-kind";

describe("codeKindOf", () => {
  test.each([
    ["src/a.ts", "production"],
    ["package.json", "production"],
    [".github/workflows/ci.yml", "production"],
    ["CLAUDE.md", "production"],
    ["apps/web/AGENTS.md", "production"],
    [".claude/skills/release/SKILL.md", "production"],
    [".afktory/pr-template.md", "production"],
    [".afk-factory/pr-template.md", "production"],
    ["src/agent/instructions.md", "production"],
    ["Makefile", "production"],
    ["GEMINI.md", "production"],
    [".github/copilot-instructions.md", "production"],
    [".agents/skills/a/notes.md", "production"],
    ["app/page.mdx", "production"],
    ["lib/ab_test.ts", "production"],
    ["src/a.small.test.ts", "test"],
    ["src/a.test-support.ts", "test"],
    ["e2e/login.ts", "test"],
    ["pkg/store_test.go", "test"],
    ["tests/data.json", "test"],
    ["README.md", "document"],
    ["docs/guide/setup.mdx", "document"],
    ["bun.lock", "generated"],
    ["web/package-lock.json", "generated"],
    ["src/api.generated.ts", "generated"],
    ["src/db/migrations/meta/0001_snapshot.json", "generated"],
    ["drizzle/meta/_journal.json", "generated"],
    ["src/db/migrations/0001_add_a.sql", "production"],
    ["src/meta/a.json", "production"],
  ] as const)("%s is %s", (path, kind) => {
    expect(codeKindOf(path)).toBe(kind);
  });
});
