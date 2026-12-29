import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { readPid, waitForPid } from "@/server/infrastructure/process/pid-file";

import {
  createRepository,
  isRunning,
  type TestRepository,
} from "./repository.test-support";
import { DIFF_OPTIONS, runMutation } from "./run";
import type { StartStryker, StrykerInput } from "./stryker";
import type { StartTypecheck } from "./typecheck";

const SOURCE = "src/server/domain/a.ts";
const NEIGHBOR = "src/server/domain/a.small.test.ts";

let repository: TestRepository | undefined;

afterEach(() => {
  repository?.remove();
  repository = undefined;
});

async function prepare(
  after: Readonly<Record<string, string>>,
  before: Readonly<Record<string, string>> = {},
) {
  repository = await createRepository({ "README.md": "", ...before }, after);
  return repository;
}

function run(
  { root, base, reportPath }: TestRepository,
  startStryker: StartStryker,
  options: {
    timeoutMs?: number;
    signal?: AbortSignal;
    startTypecheck?: StartTypecheck;
  } = {},
) {
  return runMutation({
    root,
    base,
    reportPath,
    timeoutMs: 60_000,
    signal: new AbortController().signal,
    startStryker,
    startTypecheck: fakeTypecheck("exit 0"),
    ...options,
  });
}

const mustNotStart: StartStryker = () => {
  throw new Error("Stryker was started.");
};

// 型検査の代わりに、写しの直下でシェルの1行を動かす。
function fakeTypecheck(script: string): StartTypecheck {
  return (tree) =>
    Bun.spawn(["/bin/sh", "-c", script], {
      cwd: tree,
      stdio: ["ignore", "pipe", "ignore"],
    });
}

const mutantAt = (line: number) => ({
  status: "Survived",
  mutatorName: "Regex",
  replacement: "MUTANT",
  location: { start: { line, column: 1 }, end: { line, column: 2 } },
});

// Stryker の代わりに、シェルの1行を動かす。報告は、起こす前に置く。
function fakeStryker(script: string, received: StrykerInput[] = []) {
  const start: StartStryker = (input) => {
    received.push(input);
    const reportPath = join(input.workDir, "report.json");
    writeFileSync(
      reportPath,
      JSON.stringify({
        files: { [SOURCE]: { mutants: [mutantAt(1), mutantAt(2)] } },
      }),
    );
    const child = Bun.spawn(["/bin/sh", "-c", script], {
      cwd: input.root,
      stdio: ["ignore", "ignore", "ignore"],
    });
    return { child, reportPath };
  };
  return start;
}

// 利用者の git の設定と属性を、`home` の下から読ませて動かす。
async function withHome(home: string, action: () => Promise<void>) {
  const { HOME, XDG_CONFIG_HOME, GIT_CONFIG_GLOBAL } = process.env;
  process.env.HOME = home;
  delete process.env.XDG_CONFIG_HOME;
  // あると、`home` の `.gitconfig` が読まれない。
  delete process.env.GIT_CONFIG_GLOBAL;
  try {
    await action();
  } finally {
    if (HOME === undefined) delete process.env.HOME;
    else process.env.HOME = HOME;
    if (XDG_CONFIG_HOME !== undefined) {
      process.env.XDG_CONFIG_HOME = XDG_CONFIG_HOME;
    }
    if (GIT_CONFIG_GLOBAL !== undefined) {
      process.env.GIT_CONFIG_GLOBAL = GIT_CONFIG_GLOBAL;
    }
  }
}

// 失敗の文。失敗しなければ、空の文。
function failureOf(running: Promise<void>): Promise<string> {
  return running.then(
    () => "",
    (error: unknown) => String(error),
  );
}

describe("runMutation", () => {
  test("writes a report without mutants when no target line changed", async () => {
    const repo = await prepare({ "src/client/a.ts": "1;\n" });
    await run(repo, mustNotStart);
    expect(await Bun.file(repo.reportPath).json()).toMatchObject({ files: {} });
  });

  test("writes only the mutants on the changed lines", async () => {
    const repo = await prepare(
      { [SOURCE]: "1;\n3;\n" },
      { [SOURCE]: "1;\n2;\n", [NEIGHBOR]: "" },
    );
    await run(repo, fakeStryker("exit 0"));
    expect(await Bun.file(repo.reportPath).json()).toEqual({
      files: { [SOURCE]: { mutants: [mutantAt(2)] } },
    });
  });

  test("passes the neighbors and the tests that only lost lines", async () => {
    const shortened = "tools/b.small.test.ts";
    const repo = await prepare(
      { [SOURCE]: "1;\n", [shortened]: "1;\n" },
      {
        [NEIGHBOR]: "",
        [shortened]: "1;\n2;\n",
        "src/server/domain/c.small.test.ts": "",
      },
    );
    const received: StrykerInput[] = [];
    await run(repo, fakeStryker("exit 0", received));
    expect(received[0]?.targets.testFiles).toEqual([NEIGHBOR, shortened]);
  });

  test("ignores the user's attributes in the diff but keeps the user's ignored files", async () => {
    const repo = await prepare({ [SOURCE]: "1;\n", [NEIGHBOR]: "" });
    const home = dirname(repo.reportPath);
    await Bun.write(join(home, ".config/git/attributes"), "* -diff\n");
    await Bun.write(join(home, ".config/git/ignore"), "ignored.txt\n");
    await Bun.write(join(repo.root, "ignored.txt"), "");
    const received: StrykerInput[] = [];
    await withHome(home, () => run(repo, fakeStryker("exit 0", received)));
    expect([...(received[0]?.targets.lines.keys() ?? [])]).toEqual([SOURCE]);
  });

  test("ignores the user's git config in the diff", async () => {
    // 既定の比べ方では1行目だけが、patience では2行目と3行目が、足した行になる。
    const repo = await prepare(
      { [SOURCE]: "2;\n1;\n1;\n3;\n" },
      { [SOURCE]: "1;\n1;\n2;\n3;\n", [NEIGHBOR]: "" },
    );
    const home = dirname(repo.reportPath);
    await Bun.write(
      join(home, ".gitconfig"),
      "[diff]\n\talgorithm = patience\n",
    );
    const received: StrykerInput[] = [];
    await withHome(home, () => run(repo, fakeStryker("exit 0", received)));
    expect([...(received[0]?.targets.lines.get(SOURCE) ?? [])]).toEqual([1]);
  });

  test("fails without a report when the targets have no tests", async () => {
    const repo = await prepare({ [SOURCE]: "1;\n" });
    const message = await failureOf(run(repo, mustNotStart));
    expect([message, existsSync(repo.reportPath)]).toEqual([
      expect.stringContaining("No tests found"),
      false,
    ]);
  });

  test("fails without a report when Stryker fails", async () => {
    const repo = await prepare({ [SOURCE]: "1;\n", [NEIGHBOR]: "" });
    const message = await failureOf(run(repo, fakeStryker("exit 3")));
    expect([message, existsSync(repo.reportPath)]).toEqual([
      expect.stringContaining("exit code 3"),
      false,
    ]);
  });

  test.each([
    ["a changed file", "README.md"],
    ["a new file", "new.txt"],
  ])("refuses uncommitted changes (%s)", async (_case, path) => {
    const repo = await prepare({ [SOURCE]: "1;\n", [NEIGHBOR]: "" });
    await Bun.write(join(repo.root, path), "changed");
    expect(await failureOf(run(repo, mustNotStart))).toContain(path);
  });

  // 中断は、Stryker が動き出してから届ける。先に届くと、pid を書く前に止まり、残したものを確かめられない。
  test.each<[string, number, (interruption: AbortController) => void]>([
    ["the deadline", 1500, () => undefined],
    ["an interruption", 60_000, (interruption) => interruption.abort()],
  ])(
    "leaves nothing behind when stopped by %s",
    async (_case, timeoutMs, stop) => {
      const repo = await prepare({ [SOURCE]: "1;\n", [NEIGHBOR]: "" });
      const pidFile = join(repo.tmp, "pid");
      const received: StrykerInput[] = [];
      const interruption = new AbortController();
      const failure = failureOf(
        run(
          repo,
          fakeStryker(`sleep 60 & echo $! > '${pidFile}'; wait`, received),
          { timeoutMs, signal: interruption.signal },
        ),
      );
      const pid = await waitForPid(pidFile);
      stop(interruption);
      const message = await failure;
      expect({
        message,
        report: existsSync(repo.reportPath),
        running: isRunning(pid),
        changes: repo.git("status", "--porcelain"),
        workDir: existsSync(received[0]?.workDir ?? "/"),
      }).toEqual({
        message: expect.stringContaining("Stopped before Stryker"),
        report: false,
        running: false,
        changes: "",
        workDir: false,
      });
    },
  );

  test("stops what Stryker leaves behind after it finished", async () => {
    const repo = await prepare({ [SOURCE]: "1;\n", [NEIGHBOR]: "" });
    const pidFile = join(repo.tmp, "pid");
    // 控えは1秒ごとなので、それより長く動いてから終わる。
    await run(
      repo,
      fakeStryker(`sleep 60 & echo $! > '${pidFile}'; sleep 2.5`),
    );
    const pid = readPid(pidFile);
    expect(pid === undefined || isRunning(pid)).toBe(false);
  });
});

describe("runMutation while it checks types", () => {
  const FILES = { [SOURCE]: "1;\n2;\n", [NEIGHBOR]: "" };
  const FAIL = "echo 'a.ts(1,1): error TS1: x'; exit 1";

  async function reportedLines(repo: TestRepository): Promise<number[]> {
    const { files } = await Bun.file(repo.reportPath).json();
    const mutants: ReturnType<typeof mutantAt>[] = files[SOURCE]?.mutants ?? [];
    return mutants.map((mutant) => mutant.location.start.line);
  }

  test("drops only the survivors that the type check catches", async () => {
    const repo = await prepare(FILES);
    await run(repo, fakeStryker("exit 0"), {
      startTypecheck: fakeTypecheck(`grep -q '^MUTANT' ${SOURCE} || exit 0
        head -1 ${SOURCE} | grep -q MUTANT || exit 0
        ${FAIL}`),
    });
    expect(await reportedLines(repo)).toEqual([2]);
  });

  test("ignores the user's attributes in the copies", async () => {
    const repo = await prepare(FILES);
    const home = dirname(repo.reportPath);
    await Bun.write(
      join(home, ".config/git/attributes"),
      "*.ts export-ignore\n",
    );
    await withHome(home, () =>
      run(repo, fakeStryker("exit 0"), {
        startTypecheck: fakeTypecheck(
          `grep -q MUTANT ${SOURCE} || exit 0; ${FAIL}`,
        ),
      }),
    );
    expect(await reportedLines(repo)).toEqual([]);
  });

  test.each([
    ["fails without any mutant", FAIL],
    ["fails without a type error", "grep -q MUTANT src -r && exit 1; exit 0"],
  ])("keeps every survivor when the check %s", async (_case, script) => {
    const repo = await prepare(FILES);
    await run(repo, fakeStryker("exit 0"), {
      startTypecheck: fakeTypecheck(script),
    });
    expect(await reportedLines(repo)).toEqual([1, 2]);
  });

  test("keeps every survivor when the check cannot start", async () => {
    const repo = await prepare(FILES);
    await run(repo, fakeStryker("exit 0"), {
      startTypecheck: () => {
        throw new Error("cannot start");
      },
    });
    expect(await reportedLines(repo)).toEqual([1, 2]);
  });

  test("keeps only the survivor whose check cannot start", async () => {
    const repo = await prepare(FILES);
    await run(repo, fakeStryker("exit 0"), {
      startTypecheck: (tree) => {
        const source = readFileSync(join(tree, SOURCE), "utf8");
        if (source.startsWith("MUTANT")) throw new Error("cannot start");
        return fakeTypecheck(`grep -q MUTANT ${SOURCE} || exit 0; ${FAIL}`)(
          tree,
        );
      },
    });
    expect(await reportedLines(repo)).toEqual([1]);
  });

  // 1行目の変異はすぐに捕まえ、2行目の変異では終わらない型検査。pid は、シェルが起こした孫のものである。
  function hangingTypecheck(pidFile: string) {
    return fakeTypecheck(`grep -q MUTANT ${SOURCE} || exit 0
      if head -1 ${SOURCE} | grep -q MUTANT; then ${FAIL}; fi
      sleep 60 & echo $! > '${pidFile}'; wait`);
  }

  // 道具の一時フォルダを、調べられる場所に作らせる。
  async function withTmp<T>(tmp: string, action: () => Promise<T>): Promise<T> {
    const { TMPDIR } = process.env;
    process.env.TMPDIR = tmp;
    try {
      return await action();
    } finally {
      if (TMPDIR === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = TMPDIR;
    }
  }

  test("writes the report with the unchecked survivors at the deadline", async () => {
    const repo = await prepare(FILES);
    const pidFile = join(dirname(repo.reportPath), "pid");
    await withTmp(repo.tmp, () =>
      run(repo, fakeStryker("exit 0"), {
        timeoutMs: 4000,
        startTypecheck: hangingTypecheck(pidFile),
      }),
    );
    const pid = readPid(pidFile);
    expect({
      lines: await reportedLines(repo),
      started: pid !== undefined,
      running: pid !== undefined && isRunning(pid),
      changes: repo.git("status", "--porcelain"),
      temporary: readdirSync(repo.tmp),
    }).toEqual({
      lines: [2],
      started: true,
      running: false,
      changes: "",
      temporary: [],
    });
    // 締め切りまで必ず待つので、既定の5秒では、重いときに足りない。
  }, 20_000);

  test("writes no report when interrupted", async () => {
    const repo = await prepare(FILES);
    const pidFile = join(dirname(repo.reportPath), "pid");
    const stop = new AbortController();
    const failure = withTmp(repo.tmp, () =>
      failureOf(
        run(repo, fakeStryker("exit 0"), {
          signal: stop.signal,
          startTypecheck: hangingTypecheck(pidFile),
        }),
      ),
    );
    const pid = await waitForPid(pidFile);
    stop.abort();
    expect({
      message: await failure,
      report: existsSync(repo.reportPath),
      running: isRunning(pid),
      temporary: readdirSync(repo.tmp),
    }).toEqual({
      message: expect.stringContaining("Interrupted"),
      report: false,
      running: false,
      temporary: [],
    });
  });
});

describe("DIFF_OPTIONS", () => {
  test("equals the options of textDiff in git-workspace.ts", async () => {
    const source = await Bun.file(
      join(
        import.meta.dir,
        "../../src/server/infrastructure/git/git-workspace.ts",
      ),
    ).text();
    const optionsIn = (block: RegExp) =>
      [...(block.exec(source)?.[0] ?? "").matchAll(/"(-[^"]*[^"-])"/g)].map(
        (match) => match[1] ?? "",
      );
    const guards = optionsIn(/const DIFF_GUARDS = \[[^\]]*\]/);
    const own = optionsIn(/async function textDiff\([\s\S]*?\.\.\.DIFF_GUARDS/);
    expect([...own, ...guards]).toEqual(DIFF_OPTIONS);
  });
});
