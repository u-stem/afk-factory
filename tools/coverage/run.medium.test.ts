import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { SKIP_ENV } from "@tools/run-queue/policy";

import { waitForPid } from "@/server/infrastructure/process/pid-file.test-support";

import { LOWER_LIMIT_ENV } from "./file-times";
import { UNLOADED_LIST } from "./unloaded";

// run.ts を、一時フォルダに作った小さな試しのプロジェクトに向けて、本物の `bun` で流す。
// 試しのプロジェクトは、このリポジトリの preload を、自分の `src/` に使う。

const PRELOAD = join(import.meta.dir, "preload.ts");
const RUN = join(import.meta.dir, "run.ts");
const TIMEOUT_MS = 60_000;

// 外側の `bun run test:parallel` の環境を、内側の実行に持ち込まない。
const INHERITED_BLOCKLIST = new Set([
  "COVERAGE",
  "COVERAGE_ROOT",
  "COVERAGE_FRAGMENT_DIR",
  "BUN_TEST_WORKER_ID",
  "JEST_WORKER_ID",
  LOWER_LIMIT_ENV,
]);

const GREET = `export function greet(loud: boolean) {
  return loud ? "HI" : "hi";
}
`;

const BOTH_BRANCHES = `import { expect, test } from "bun:test";
import { greet } from "./greet";

test("loud", () => {
  expect(greet(true)).toBe("HI");
});

test("quiet", () => {
  expect(greet(false)).toBe("hi");
});
`;

const ONE_BRANCH = `import { expect, test } from "bun:test";
import { greet } from "./greet";

test("loud", () => {
  expect(greet(true)).toBe("HI");
});
`;

const EXITS_WITH_ZERO = `import { test } from "bun:test";
import { greet } from "./greet";

test("exits in the middle", () => {
  greet(true);
  process.exit(0);
});
`;

const WAITS_FOR_A_SIGNAL = `import { test } from "bun:test";
import { renameSync, writeFileSync } from "node:fs";

test("waits", async () => {
  writeFileSync("pid.tmp", String(process.pid));
  renameSync("pid.tmp", "pid");
  await Bun.sleep(60_000);
}, 70_000);
`;

let project: string;

beforeEach(() => {
  project = mkdtempSync(join(realpathSync(tmpdir()), "afk-run-"));
  writeFileSync(
    join(project, "bunfig.toml"),
    `[test]\ncoverageSkipTestFiles = true\npreload = [${JSON.stringify(PRELOAD)}]\n`,
  );
});

afterEach(() => {
  rmSync(project, { recursive: true, force: true });
});

function addFiles(files: Record<string, string>) {
  for (const [name, content] of Object.entries(files)) {
    const path = join(project, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
}

function start(
  extraEnv: Record<string, string> = {},
  args: readonly string[] = [],
) {
  const inherited = Object.entries(process.env).filter(
    ([name]) => !INHERITED_BLOCKLIST.has(name),
  );
  return Bun.spawn([process.execPath, RUN, ...args], {
    cwd: project,
    env: {
      ...Object.fromEntries(inherited),
      COVERAGE_ROOT: project,
      // 本物の順番待ちの鍵を取らない。このテストだけを流したときに、ほかの重い実行を待たないため。
      [SKIP_ENV]: "1",
      ...extraEnv,
    },
    stdout: "pipe",
    stderr: "pipe",
  });
}

async function run(
  extraEnv: Record<string, string> = {},
  args: readonly string[] = [],
) {
  const child = start(extraEnv, args);
  const [exitCode, stderr] = await Promise.all([
    child.exited,
    new Response(child.stderr).text(),
    new Response(child.stdout).text(),
  ]);
  return { exitCode, stderr };
}

function runFolders() {
  const parent = join(project, "node_modules/.cache/coverage-fragments");
  return existsSync(parent) ? readdirSync(parent) : [];
}

describe("run.ts", () => {
  test(
    "passes when the tests pass and everything is covered",
    async () => {
      addFiles({
        "src/greet.ts": GREET,
        "src/greet.small.test.ts": BOTH_BRANCHES,
      });

      expect((await run()).exitCode).toBe(0);
    },
    TIMEOUT_MS,
  );

  test(
    "fails when a branch is not covered",
    async () => {
      addFiles({
        "src/greet.ts": GREET,
        "src/greet.small.test.ts": ONE_BRANCH,
      });

      expect((await run()).exitCode).not.toBe(0);
    },
    TIMEOUT_MS,
  );

  test(
    "says which metric is below the minimum",
    async () => {
      addFiles({
        "src/greet.ts": GREET,
        "src/greet.small.test.ts": ONE_BRANCH,
      });

      expect((await run()).stderr).toContain(
        "Coverage is below 100%: branches",
      );
    },
    TIMEOUT_MS,
  );

  test(
    "fails when a test ends the run with exit code 0",
    async () => {
      addFiles({
        "src/greet.ts": GREET,
        "src/greet.small.test.ts": EXITS_WITH_ZERO,
      });

      expect((await run()).exitCode).not.toBe(0);
    },
    TIMEOUT_MS,
  );

  test(
    "says that no coverage data was written when a test ends the run",
    async () => {
      addFiles({
        "src/greet.ts": GREET,
        "src/greet.small.test.ts": EXITS_WITH_ZERO,
      });

      expect((await run()).stderr).toContain("No coverage data was written");
    },
    TIMEOUT_MS,
  );

  test(
    "does not check the coverage when it is off",
    async () => {
      addFiles({
        "src/greet.ts": GREET,
        "src/greet.small.test.ts": ONE_BRANCH,
      });

      expect((await run({ COVERAGE: "off" })).exitCode).toBe(0);
    },
    TIMEOUT_MS,
  );

  test(
    "removes its folder for the fragments after a run",
    async () => {
      addFiles({
        "src/greet.ts": GREET,
        "src/greet.small.test.ts": BOTH_BRANCHES,
      });

      await run();

      expect(runFolders()).toEqual([]);
    },
    TIMEOUT_MS,
  );

  describe("with a file that no test loads", () => {
    // `greet` だけを読み込むテストと、どこからも読み込まれない `unused` を置く。
    function addUnused(list?: string) {
      addFiles({
        "src/greet.ts": GREET,
        "src/greet.small.test.ts": BOTH_BRANCHES,
        "src/unused.ts": "export const unused = 1;\n",
        ...(list === undefined ? {} : { [UNLOADED_LIST]: list }),
      });
    }

    test(
      "fails and names the file",
      async () => {
        addUnused();

        const { exitCode, stderr } = await run();

        expect([exitCode, stderr]).toEqual([
          1,
          expect.stringContaining("\n  src/unused.ts"),
        ]);
      },
      TIMEOUT_MS,
    );

    test(
      "passes when the file is in the list",
      async () => {
        addUnused("src/unused.ts\n");

        expect((await run()).exitCode).toBe(0);
      },
      TIMEOUT_MS,
    );

    test(
      "fails when a test loads a listed file",
      async () => {
        addUnused("src/unused.ts\nsrc/greet.ts\n");

        const { exitCode, stderr } = await run();

        expect([exitCode, stderr]).toEqual([
          1,
          expect.stringContaining("Remove them:\n  src/greet.ts"),
        ]);
      },
      TIMEOUT_MS,
    );

    test(
      "is not checked when only some tests are asked for",
      async () => {
        addUnused();

        expect((await run({}, ["src/greet"])).exitCode).toBe(0);
      },
      TIMEOUT_MS,
    );

    test(
      "says that it was not checked when only some tests are asked for",
      async () => {
        addUnused();

        expect((await run({}, ["src/greet"])).stderr).toContain(
          "Files that no test loads were not checked",
        );
      },
      TIMEOUT_MS,
    );
  });

  describe("with a file over the time limit", () => {
    const SLOW_PATH = "src/slow.small.test.ts";

    // 1ミリ秒を上限にして、必ず超えるテストを流す。
    function runSlow(env: Record<string, string>) {
      addFiles({
        [SLOW_PATH]: `import { test } from "bun:test";
test("waits", () => Bun.sleep(50));
`,
      });
      return run({ COVERAGE: "off", ...env });
    }

    test(
      "names the file and passes outside CI",
      async () => {
        const { exitCode, stderr } = await runSlow({
          CI: "",
          [LOWER_LIMIT_ENV]: "1",
        });

        expect([exitCode, stderr]).toEqual([
          0,
          expect.stringMatching(
            /over the target of .*\n {2}\d+\.\ds {2}src\/slow/,
          ),
        ]);
      },
      TIMEOUT_MS,
    );

    test(
      "fails on CI",
      async () => {
        const { exitCode, stderr } = await runSlow({
          CI: "true",
          [LOWER_LIMIT_ENV]: "1",
        });

        expect([exitCode, stderr]).toEqual([
          1,
          expect.stringContaining("over the CI limit"),
        ]);
      },
      TIMEOUT_MS,
    );

    test(
      "says nothing for a file within the target",
      async () => {
        const { exitCode, stderr } = await runSlow({ CI: "true" });

        expect([exitCode, stderr]).toEqual([
          0,
          expect.not.stringContaining("Test files over"),
        ]);
      },
      TIMEOUT_MS,
    );
  });

  describe("with a test that does not end", () => {
    const HANGS = `import { test } from "bun:test";
test("hangs", () => new Promise(() => {}));
`;

    async function runHanging(args: readonly string[] = []) {
      addFiles({ "src/hangs.small.test.ts": HANGS });
      return run({ COVERAGE: "off" }, args);
    }

    // 上限の値が本当に効くことを確かめるため、必ず20秒待つ。このファイルの時間の多くは、このテストが占める。
    // ファイルの時間が目安(`file-times.ts`)を超えるようになったら、このテストを別のファイルに分ける。
    test(
      "fails it after 20 seconds",
      async () => {
        const { exitCode, stderr } = await runHanging();

        expect([exitCode, stderr]).toEqual([
          1,
          expect.stringContaining("timed out after 20000ms"),
        ]);
      },
      TIMEOUT_MS,
    );

    test(
      "uses the timeout given as an argument",
      async () => {
        const { exitCode, stderr } = await runHanging(["--timeout", "100"]);

        expect([exitCode, stderr]).toEqual([
          1,
          expect.stringContaining("timed out after 100ms"),
        ]);
      },
      TIMEOUT_MS,
    );
  });

  describe("when it is stopped by a signal", () => {
    async function stopWhileWaiting() {
      addFiles({ "src/waits.small.test.ts": WAITS_FOR_A_SIGNAL });
      const child = start();
      const testPid = await waitForPid(join(project, "pid"), 30_000);
      child.kill("SIGTERM");
      const exitCode = await child.exited;
      return { exitCode, testPid };
    }

    test(
      "exits with the code for SIGTERM",
      async () => {
        expect((await stopWhileWaiting()).exitCode).toBe(143);
      },
      TIMEOUT_MS,
    );

    test(
      "stops the tests",
      async () => {
        const { testPid } = await stopWhileWaiting();

        expect(() => process.kill(testPid, 0)).toThrow();
      },
      TIMEOUT_MS,
    );

    test(
      "removes its folder for the fragments",
      async () => {
        await stopWhileWaiting();

        expect(runFolders()).toEqual([]);
      },
      TIMEOUT_MS,
    );
  });
});
