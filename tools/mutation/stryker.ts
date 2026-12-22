// Stryker の設定を作り、起こす。

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { EXCLUDED_MUTATORS } from "./report";
import { mutateRanges, type Targets } from "./targets";

// 道具の側の依存から解決する。流す木(cwd)が、これらを依存に持たない古い木でも動かすため。
// 文字列を直に書くと、knip が、依存を使っていると数える。
const CORE = import.meta.resolve("@stryker-mutator/core");
const RUNNER = import.meta.resolve("@hughescr/stryker-bun-runner");
// core は `dist/src/index.js` を公開し、bin を公開しないので、そこからの相対で求める。
const STRYKER_BIN = fileURLToPath(new URL("../../bin/stryker.js", CORE));

const COVERAGE_OFF = { COVERAGE: "off" };

/** Stryker に渡すもの。 */
export type StrykerInput = {
  /** 流す木の直下。 */
  readonly root: string;
  /** この実行だけの一時フォルダ。設定、写し、報告、テストの一時ファイルを、すべてここに置く。 */
  readonly workDir: string;
  readonly targets: Targets;
};

/** Stryker を起こす関数。子は、呼ぶ側が止める。 */
export type StartStryker = (input: StrykerInput) => {
  readonly child: Bun.Subprocess;
  /** Stryker が報告を書く場所。 */
  readonly reportPath: string;
};

/**
 * Stryker の設定を作る。
 *
 * @param targets 変異をかける行と、流すテスト。
 * @param workDir この実行だけの一時フォルダの絶対パス。
 * @param reportPath Stryker が報告を書く場所の絶対パス。
 * @returns JSON にして渡す設定。
 */
export function strykerConfig(
  targets: Targets,
  workDir: string,
  reportPath: string,
) {
  return {
    mutate: mutateRanges(targets.lines),
    concurrency: 3,
    mutator: { excludedMutations: EXCLUDED_MUTATORS },
    // 読み込みで決まる値の変異も試す。飛ばすと速いが、正規表現の定数などの穴を見逃す。
    ignoreStatic: false,
    inPlace: false,
    incremental: false,
    // ランナーは、写しのパスに `.stryker-tmp/sandbox-` があることで、写しの中だと見分ける。
    tempDirName: join(workDir, ".stryker-tmp"),
    // 既定の HTML の報告は、作業のフォルダに書かれる。
    reporters: ["json"],
    jsonReporter: { fileName: reportPath },
    // Stryker は、git が無視するファイルも写す。テストに要らない出力と、開発用の DB を外す。
    ignorePatterns: [
      "/data",
      "/coverage",
      "/test-results",
      "/playwright-report",
      "/.claude",
    ],
    // 既定では、すべてのファイルの先頭に `// @ts-nocheck` を足す。テストは型を検査しないので、要らない。
    disableTypeChecks: false,
    // ランナーが対応するのは、TypeScript 6 までである。ないファイルを指して、tsconfig.json を読ませない。
    tsconfigFile: join(workDir, "no-tsconfig.json"),
    allowConsoleColors: false,
    plugins: [RUNNER],
    testRunner: "bun",
    bun: {
      bunPath: process.execPath,
      testFiles: targets.testFiles,
      // 初めの1回の上限。既定の10秒では、本物の git を使うテストが間に合わない。全体は、締め切りが止める。
      timeout: 4 * 60 * 1000,
      env: COVERAGE_OFF,
    },
  };
}

/**
 * 設定を一時フォルダに書き、Stryker を Bun で起こす。
 *
 * 子を `detached` にしない。別のグループにすると、ファクトリーがコマンドをグループごと止めたときに残るため。
 *
 * @param input 流す木、一時フォルダ、対象。
 * @returns 起こした子と、報告の場所。
 */
export const startStryker: StartStryker = ({ root, workDir, targets }) => {
  const reportPath = join(workDir, "stryker-report.json");
  const configPath = join(workDir, "stryker.config.json");
  const tmp = join(workDir, "tmp");
  mkdirSync(tmp);
  writeFileSync(
    configPath,
    JSON.stringify(strykerConfig(targets, workDir, reportPath)),
  );
  const child = Bun.spawn(
    [process.execPath, "--bun", STRYKER_BIN, "run", configPath],
    {
      cwd: root,
      // 途中で止めたテストとランナーの一時ファイルも、一時フォルダごと消せるようにする。
      env: { ...process.env, ...COVERAGE_OFF, TMPDIR: tmp },
      stdio: ["ignore", "inherit", "inherit"],
    },
  );
  return { child, reportPath };
};
