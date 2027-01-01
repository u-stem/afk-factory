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
    "knip-production",
  ])("include %s", async (name) => {
    const read = parseRepoConfig(
      await Bun.file(join(REPO_ROOT, ".afktory", "config.json")).text(),
    );
    const checks = read.kind === "present" ? read.config.checks : [];
    expect(selectChecks(checks).map((check) => check.name)).toContain(name);
  });
});

// `CI=true` のない knip は、git のフックを止めた環境で、lefthook を未使用と出す。
describe("the knip command", () => {
  // 作業用の文書は、コミットしないので除く。
  const documents = [
    "CLAUDE.md",
    "README.md",
    ...new Bun.Glob("docs/**/*.md").scanSync({ cwd: REPO_ROOT }),
  ].filter((path) => !path.startsWith("docs/superpowers/"));

  const configured = async () => {
    const read = parseRepoConfig(
      await Bun.file(join(REPO_ROOT, ".afktory", "config.json")).text(),
    );
    const checks = read.kind === "present" ? read.config.checks : [];
    return checks
      .filter(({ name }) => name === "knip" || name === "knip-production")
      .map(({ run }) => run);
  };

  // 検査を弱める引数の違いも見つけるため、バッククォートか行末までを読む。
  const writtenIn = async (path: string) => {
    const text = await Bun.file(join(REPO_ROOT, path)).text();
    return (
      text.match(/(?:env )?(?:CI=\S+ )?bunx (?:--bun )?knip\b[^`\n]*/g) ?? []
    );
  };

  test.each(["CLAUDE.md", ".github/workflows/ci.yml"])(
    "is written in %s as in the settings",
    async (path) => {
      expect([...new Set(await writtenIn(path))]).toEqual(await configured());
    },
  );

  test("is never written differently in the documents", async () => {
    const commands = await configured();
    const different: string[] = [];
    for (const path of documents) {
      for (const command of await writtenIn(path)) {
        if (!commands.includes(command)) different.push(`${path}: ${command}`);
      }
    }
    expect(different).toEqual([]);
  });
});
