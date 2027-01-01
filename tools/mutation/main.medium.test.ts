import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import { createMutationReportFile } from "@/server/infrastructure/mutation-report";
import { childEnv } from "@/server/infrastructure/process/child-env";
import { waitForPid } from "@/server/infrastructure/process/pid-file.test-support";

import {
  createRepository,
  isRunning,
  type TestRepository,
} from "./repository.test-support";

// 本物の Stryker とランナーを、小さなリポジトリで流す。設定が、固定した版で効くことを確かめる。

const MAIN = join(import.meta.dir, "main.ts");
const SOURCE = "src/server/domain/range.ts";
const TIMEOUT_MS = 60_000;
// `node_modules` のないリポジトリでは、Bun が足りない依存を外のネットワークへ取りに行く。遅くなるので切る。
const NO_AUTO_INSTALL = { "bunfig.toml": '[install]\nauto = "disable"\n' };

// ファクトリーがコマンドに渡す環境と同じく、許した変数だけを渡す。
function spawnMain(repo: TestRepository) {
  const bin = join(dirname(repo.reportPath), "bin");
  mkdirSync(bin);
  // `node` を呼べば、印のファイルが残る。
  placeFakeCommand(join(bin, "node"), `touch '${bin}/node-was-used'; exit 1`);
  const child = Bun.spawn([process.execPath, MAIN], {
    cwd: repo.root,
    env: {
      ...childEnv(process.env, {}),
      HOME: dirname(repo.reportPath),
      PATH: `${bin}:${process.env.PATH}`,
      TMPDIR: repo.tmp,
      AFK_MUTATION_BASE: repo.base,
      AFK_MUTATION_REPORT: repo.reportPath,
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  return { child, nodeMark: join(bin, "node-was-used") };
}

describe("a finished run", () => {
  let repo: TestRepository;
  let nodeMark: string;
  let exitCode: number;

  beforeAll(async () => {
    repo = await createRepository(
      { [SOURCE]: 'export const NAME = "a";\n' },
      {
        [SOURCE]: [
          'export const NAME = "a";',
          "const RANGE = /^\\d+$/;",
          'export const label = () => "changed";',
          "export const isRange = (text: string) => RANGE.test(text);",
          "export const sizeOf = (text?: string) => (text === undefined ? 0 : text.length);",
          "",
        ].join("\n"),
        "tsconfig.json": JSON.stringify({
          compilerOptions: { strict: true, types: [], target: "ESNext" },
          files: [SOURCE],
        }),
        ...NO_AUTO_INSTALL,
        "src/server/domain/range.small.test.ts": [
          'import { expect, test } from "bun:test";',
          'import { isRange, label } from "./range";',
          'test("reads a digit", () => {',
          '  expect([isRange("1"), isRange("a1"), isRange("1a"), isRange("a")]).toEqual([true, false, false, false]);',
          '  expect(label()).toBe("changed");',
          '  expect(process.env.COVERAGE).toBe("off");',
          "});",
          "",
        ].join("\n"),
      },
    );
    const { child, nodeMark: mark } = spawnMain(repo);
    nodeMark = mark;
    const stderr = await new Response(child.stderr).text();
    exitCode = await child.exited;
    if (exitCode !== 0) console.error(stderr);
  }, TIMEOUT_MS);

  afterAll(() => repo.remove());

  test("exits with 0", () => {
    expect(exitCode).toBe(0);
  });

  test("reports a surviving mutant of a module constant to the factory", async () => {
    const read = await createMutationReportFile().read(repo.reportPath);
    const mutants = read.kind === "report" ? read.mutants : [];
    expect(mutants).toContainEqual(
      expect.objectContaining({
        path: SOURCE,
        status: "Survived",
        mutatorName: "Regex",
        replacement: "/^\\d$/",
      }),
    );
  });

  test("reports no surviving mutant that breaks the types", async () => {
    // `text === undefined` を `false` か `!==` に変えると、`text.length` が型の誤りになる。テストは `sizeOf` を呼ばない。
    const read = await createMutationReportFile().read(repo.reportPath);
    const replacements =
      read.kind === "report"
        ? read.mutants
            .filter((m) => m.location.start.line === 5)
            .map((m) => m.replacement)
        : [];
    expect([
      replacements.length > 0,
      replacements.includes("false"),
      replacements.includes("text !== undefined"),
    ]).toEqual([true, false, false]);
  });

  test("reports no mutants of strings", async () => {
    const read = await createMutationReportFile().read(repo.reportPath);
    const names =
      read.kind === "report" ? read.mutants.map((m) => m.mutatorName) : [];
    expect(names).not.toContain("StringLiteral");
  });

  test("leaves the repository and the temporary folder clean", () => {
    expect([repo.git("status", "--porcelain"), readdirSync(repo.tmp)]).toEqual([
      "",
      [],
    ]);
  });

  test("does not use node", () => {
    expect(existsSync(nodeMark)).toBe(false);
  });
});

describe("an interrupted run", () => {
  test(
    "stops the running test and leaves nothing behind",
    async () => {
      const repo = await createRepository(
        { "README.md": "" },
        {
          ...NO_AUTO_INSTALL,
          [SOURCE]: "export const one = () => 1;\n",
          "src/server/domain/range.small.test.ts": [
            'import { test } from "bun:test";',
            'import { one } from "./range";',
            'test("hangs", async () => {',
            `  await Bun.write(process.env.HOME + "/pid", String(process.pid * one()));`,
            "  await Bun.sleep(60_000);",
            "}, 60_000);",
            "",
          ].join("\n"),
        },
      );
      try {
        const home = dirname(repo.reportPath);
        const { child } = spawnMain(repo);
        const pid = await waitForPid(join(home, "pid"), 30_000);
        child.kill("SIGTERM");
        await child.exited;
        expect({
          exitCode: child.exitCode,
          running: isRunning(pid),
          report: existsSync(repo.reportPath),
          changes: repo.git("status", "--porcelain"),
          temporary: readdirSync(repo.tmp),
        }).toEqual({
          exitCode: 143,
          running: false,
          report: false,
          changes: "",
          temporary: [],
        });
      } finally {
        repo.remove();
      }
    },
    TIMEOUT_MS,
  );

  test("fails when the base is not given", () => {
    const { exitCode, stderr } = Bun.spawnSync([process.execPath, MAIN], {
      env: childEnv(process.env, {}),
    });
    expect([exitCode, stderr.toString()]).toEqual([
      1,
      "AFK_MUTATION_BASE is not set.\n",
    ]);
  });
});
