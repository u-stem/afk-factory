import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { parseRepoConfig } from "@/server/infrastructure/repo-config";

import { runChecks } from "./run";
import { selectChecks } from "./select";

const REPO_ROOT = join(import.meta.dir, "..", "..");

describe("runChecks", () => {
  test("runs the rest after a failure and keeps the given order", async () => {
    const results = await runChecks(
      [
        { name: "slow", run: "sleep 0.2; echo slow" },
        { name: "broken", run: "exit 3" },
        { name: "missing", run: "no-such-command-for-check" },
      ],
      REPO_ROOT,
      () => {},
    );
    expect(
      results.map(({ check, exitCode }) => [check.name, exitCode]),
    ).toEqual([
      ["slow", 0],
      ["broken", 3],
      ["missing", 127],
    ]);
  });

  test("keeps stdout and stderr in the order they were written", async () => {
    const [result] = await runChecks(
      [{ name: "mixed", run: "echo a; echo b >&2; echo c" }],
      REPO_ROOT,
      () => {},
    );
    expect(result?.output).toBe("a\nb\nc\n");
  });

  test("reports each check when it finishes", async () => {
    const finished: string[] = [];
    await runChecks(
      [
        { name: "slow", run: "sleep 0.5" },
        { name: "fast", run: "true" },
      ],
      REPO_ROOT,
      (result) => finished.push(result.check.name),
    );
    expect(finished).toEqual(["fast", "slow"]);
  });
});

describe("the checks of this repository", () => {
  // CLAUDE.md が `bun run check` に任せる検査が、設定から消えたか、名前を変えたら落ちる。
  test.each([
    "audit",
    "format",
    "lint",
    "complexity",
    "hidden-characters",
    "typecheck",
    "depcruise",
    "knip",
  ])("include %s", async (name) => {
    const read = parseRepoConfig(
      await Bun.file(join(REPO_ROOT, ".afktory", "config.json")).text(),
    );
    const checks = read.kind === "present" ? read.config.checks : [];
    expect(selectChecks(checks).map((check) => check.name)).toContain(name);
  });

  // `CI=true` のない knip は、git のフックを止めた環境で、lefthook を未使用と出す。
  test.each([
    "CLAUDE.md",
    ".github/workflows/ci.yml",
    "docs/development/testing.md",
  ])("writes the knip command in %s as in the settings", async (path) => {
    const read = parseRepoConfig(
      await Bun.file(join(REPO_ROOT, ".afktory", "config.json")).text(),
    );
    const checks = read.kind === "present" ? read.config.checks : [];
    const text = await Bun.file(join(REPO_ROOT, path)).text();
    const written = text.match(/(?:env )?(?:CI=\S+ )?bunx (?:--bun )?knip\b/g);
    expect([...new Set(written)]).toEqual(
      checks.filter(({ name }) => name === "knip").map(({ run }) => run),
    );
  });
});
