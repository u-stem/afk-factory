// `bun test --parallel` を流し、ワーカーごとの計測データを1つに合わせて、下限を判定する。
// `bun run test:parallel` から動く。引数は `bun test` にそのまま渡す。
// 理由と仕組みは docs/development/testing.md にある。

import { rmSync } from "node:fs";
import { join } from "node:path";

import { enterHeavyRun } from "@tools/run-queue/heavy-run";
import { isTruthy } from "@tools/run-queue/policy";

import { decideExitCode } from "./exit-code";
import { checkFileTimes, fileTimeLimits, LOWER_LIMIT_ENV } from "./file-times";
import { FRAGMENT_DIR_ENV } from "./fragment";
import { mergeFragments, readFragments } from "./merge";
import { evaluateCoverage, writeReports } from "./report";
import { ROOT } from "./root";
import { createRunDir } from "./run-dir";
import { checkUnloadedFiles } from "./unloaded";

const FRAGMENTS_PARENT = join(ROOT, "node_modules/.cache/coverage-fragments");
const REPORT_DIR = join(ROOT, "coverage");
// ファイルごとの時間の記録。Bun が、遅いファイルを先に、ワーカーへ均して配るために読む。
// 流すたびに書き直す。なくても流せる。CI は、このファイルをキャッシュに残す(.github/workflows/ci.yml)。
const TIMINGS_FILE = join(ROOT, "node_modules/.cache/test-timings.json");

// テスト1本の時間の上限(ミリ秒)。`bun run test:parallel` と CI の上限は、ここだけで決める。
// Bun の既定の5秒では、順番待ちに入らない実行(個別のテスト、ミューテーションテスト、`tsc` など)と重なったときに、
// ふだんは1秒ほどのテストまで落ちるため、延ばす。止まったテストは、この上限で落ちる。
const TEST_TIMEOUT_MS = 20_000;

const HANDLED_SIGNALS = ["SIGINT", "SIGTERM"] as const;

type HandledSignal = (typeof HANDLED_SIGNALS)[number];

// シグナルで終わったときの、シェルの慣例の終了コード（128 + シグナルの番号）。
const SIGNAL_EXIT_CODES: Record<HandledSignal, number> = {
  SIGINT: 130,
  SIGTERM: 143,
};

// 時間の記録の中身。まだなければ undefined。
async function readTimings(): Promise<string | undefined> {
  const file = Bun.file(TIMINGS_FILE);
  return (await file.exists()) ? file.text() : undefined;
}

async function main(): Promise<number> {
  const state: {
    interrupted?: HandledSignal;
    child?: ReturnType<typeof Bun.spawn>;
  } = {};
  // 中断されたら、子にも伝える。子が残らず、書き出し先も後で消せる。
  const listeners = HANDLED_SIGNALS.map((signal) => {
    const listener = () => {
      state.interrupted = signal;
      state.child?.kill(signal);
    };
    process.on(signal, listener);
    return { signal, listener };
  });

  const fragmentDir = createRunDir(FRAGMENTS_PARENT, Date.now());
  try {
    const timingsBefore = await readTimings();
    state.child = Bun.spawn(
      [
        process.execPath,
        "test",
        "--parallel",
        "--pass-with-no-tests",
        `--timings=${TIMINGS_FILE}`,
        "--update-timings",
        // 同じ引数が2つあると、Bun は後ろを使う。渡された `--timeout` が勝つよう、受け取った引数より前に置く。
        `--timeout=${TEST_TIMEOUT_MS}`,
        ...process.argv.slice(2),
      ],
      {
        cwd: ROOT,
        stdio: ["inherit", "inherit", "inherit"],
        env: { ...process.env, [FRAGMENT_DIR_ENV]: fragmentDir },
      },
    );
    // 起動の前に中断されていたときのため。
    if (state.interrupted !== undefined) state.child.kill(state.interrupted);
    await state.child.exited;
    if (state.interrupted !== undefined) {
      return SIGNAL_EXIT_CODES[state.interrupted];
    }

    const coverageOff = process.env.COVERAGE === "off";
    // `COVERAGE=off` のときは、ワーカーが何も書かないので、読まない。
    const merged = coverageOff
      ? undefined
      : mergeFragments(readFragments(fragmentDir));
    const evaluation =
      merged &&
      // 埋め込んだのにデータが無いことは、断片ごとに調べ済みなので、数は渡さない。
      evaluateCoverage(merged.data, 0);
    if (evaluation?.coverageMap !== undefined) {
      await writeReports(evaluation.coverageMap, REPORT_DIR);
    }
    // 読み込まれないファイルは、全部のテストが通ったときだけ調べる。
    // 引数で一部だけを流したときと、テストが落ちたときは、読み込まれないファイルが多く出て、意味がないためである。
    if (!coverageOff && process.argv.length > 2) {
      // 黙って飛ばすと、調べて通ったように見える。
      console.error(
        "Files that no test loads were not checked, because arguments were passed to the run",
      );
    }
    const unloadedErrors =
      merged !== undefined &&
      merged.errors.length === 0 &&
      process.argv.length === 2 &&
      state.child.exitCode === 0
        ? await checkUnloadedFiles(ROOT, evaluation?.coverageMap?.files() ?? [])
        : [];

    const fileTimes = checkFileTimes({
      before: timingsBefore,
      after: await readTimings(),
      limits: fileTimeLimits(process.env[LOWER_LIMIT_ENV]),
      ci: isTruthy(process.env.CI),
    });
    for (const notice of fileTimes.notices) console.error(notice);

    const { exitCode, messages } = decideExitCode({
      testExitCode:
        state.child.signalCode === null ? state.child.exitCode : null,
      coverageOff,
      coverageErrors: [
        ...(merged?.errors ?? []),
        ...(evaluation?.error === undefined ? [] : [evaluation.error]),
        ...unloadedErrors,
      ],
      slowFileErrors: fileTimes.errors,
    });
    for (const message of messages) console.error(message);
    return exitCode;
  } finally {
    rmSync(fragmentDir, { recursive: true, force: true });
    for (const { signal, listener } of listeners) {
      process.off(signal, listener);
    }
  }
}

// 重い実行は、マシン全体で1つずつ流す。待つ仕組みは tools/run-queue/ にある。
const lease = await enterHeavyRun({
  label: ["test:parallel", ...process.argv.slice(2)].join(" "),
});
try {
  process.exitCode = await main();
} finally {
  lease.release();
}
