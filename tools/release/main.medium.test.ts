import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// リポジトリの根。
const ROOT = join(import.meta.dir, "..", "..");

let folder: string;
let output: string;

function gitEnv(): Record<string, string> {
  return {
    PATH: process.env.PATH ?? "",
    HOME: folder,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Test",
    GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.com",
  };
}

function gitOk(args: readonly string[]): string {
  const result = Bun.spawnSync(["git", ...args], {
    cwd: folder,
    env: gitEnv(),
  });
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
  }
  return result.stdout.toString().trim();
}

// ワークフローの `plan` と同じ形の、依存を入れていないチェックアウトを作る。
// `tools/release/` のテストでないファイルと、それが読む domain のファイルと、`tsconfig.json` だけを置く。`node_modules` はない。
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "release-main-"));
  output = join(folder, "github-output");
  mkdirSync(join(folder, "tools", "release"), { recursive: true });
  mkdirSync(join(folder, "src", "server", "domain"), { recursive: true });
  for (const name of readdirSync(join(ROOT, "tools", "release"))) {
    if (name.includes(".test.")) continue;
    cpSync(
      join(ROOT, "tools", "release", name),
      join(folder, "tools", "release", name),
    );
  }
  cpSync(
    join(ROOT, "src", "server", "domain", "release-tag.ts"),
    join(folder, "src", "server", "domain", "release-tag.ts"),
  );
  cpSync(join(ROOT, "tsconfig.json"), join(folder, "tsconfig.json"));
  writeFileSync(join(folder, "package.json"), '{"version":"0.1.0"}');
  writeFileSync(output, "");
  gitOk(["init", "--quiet", "--initial-branch=main"]);
  gitOk(["add", "."]);
  gitOk(["commit", "--quiet", "-m", "feat: first"]);
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

function plan(sha: string) {
  const result = Bun.spawnSync(
    [process.execPath, "--no-install", join("tools", "release", "main.ts")],
    {
      cwd: folder,
      env: { ...gitEnv(), GITHUB_SHA: sha, GITHUB_OUTPUT: output },
    },
  );
  return {
    code: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

describe("tools/release/main.ts as a process", () => {
  test("writes only the tag to GITHUB_OUTPUT without any installed package", () => {
    plan(gitOk(["rev-parse", "HEAD"]));

    expect(readFileSync(output, "utf8")).toBe("tag=v0.1.1\n");
  });

  test("exits with 0 and says the tag", () => {
    const result = plan(gitOk(["rev-parse", "HEAD"]));

    expect([result.code, result.stdout]).toEqual([0, "v0.1.1 (new)\n"]);
  });

  test("says that the commit is already tagged", () => {
    gitOk(["tag", "v0.3.0"]);

    expect(plan(gitOk(["rev-parse", "HEAD"])).stdout).toBe(
      "v0.3.0 (already tagged)\n",
    );
  });

  test("says why it makes no release", () => {
    gitOk(["tag", "v0.3.0"]);
    writeFileSync(join(folder, "README.md"), "# x");
    gitOk(["add", "README.md"]);
    gitOk(["commit", "--quiet", "-m", "docs: second"]);
    const result = plan(gitOk(["rev-parse", "HEAD"]));

    expect([result.code, result.stdout, readFileSync(output, "utf8")]).toEqual([
      0,
      "No release: nothing that the service uses has changed since v0.3.0.\n",
      "skip=true\n",
    ]);
  });

  test("exits with 1 and writes nothing when GITHUB_SHA is not a commit id", () => {
    const result = plan("--help");

    expect([result.code, readFileSync(output, "utf8")]).toEqual([1, ""]);
  });

  test("explains a failure on the error output", () => {
    expect(plan("--help").stderr).toContain("GITHUB_SHA");
  });
});
