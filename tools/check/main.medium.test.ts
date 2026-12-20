import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const MAIN = join(import.meta.dir, "main.ts");

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "check-main-"));
  mkdirSync(join(folder, ".afk-factory"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

// 一時フォルダに設定を置いて、入口を本物のプロセスとして動かす。
function runMain(checks: readonly object[]) {
  writeFileSync(
    join(folder, ".afk-factory", "config.json"),
    JSON.stringify({ checks }),
  );
  return Bun.spawnSync([process.execPath, MAIN], { cwd: folder });
}

// 外す検査。流れると落ちるので、外れていることも分かる。
const EXCLUDED = [
  { name: "test", run: "exit 1" },
  { name: "gitleaks", run: "exit 1" },
];
const PASSING = { name: "passing", run: "true" };
const FAILING = { name: "failing", run: "exit 3" };

describe("bun run check", () => {
  test.each([
    ["all passed", [PASSING], 0],
    ["one failed", [FAILING, PASSING], 1],
  ])("exits by the outcome of the checks (%s)", (_case, checks, exitCode) => {
    expect(runMain([...checks, ...EXCLUDED]).exitCode).toBe(exitCode);
  });

  test("fails with the place of the mistake in the config", () => {
    expect(runMain([{ name: "lint" }]).stderr.toString()).toContain(
      "- checks.0.run: missing",
    );
  });
});
