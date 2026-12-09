// Bun 標準のカバレッジは分岐を測れないので、istanbul で測って下限を検査する。
// 仕組みと、実行時間を抑える工夫は docs/development/testing.md にある。

import { afterAll } from "bun:test";
import { mkdirSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { plugin } from "bun";
import type { CoverageMapData } from "istanbul-lib-coverage";
import type { Instrumenter } from "istanbul-lib-instrument";
import instrumenterPackage from "istanbul-lib-instrument/package.json";

import { claimMarker } from "./claim-marker";
import { FRAGMENT_DIR_ENV, isCoverageData, writeFragment } from "./fragment";
import { shouldInstrument } from "./policy";
import { ROOT } from "./root";

const CACHE_DIR = join(ROOT, "node_modules/.cache/coverage-instrument");
const REPORT_DIR = join(ROOT, "coverage");

// 埋め込みの設定を変えたら、末尾の数字を上げて保存済みのコードを捨てる。
const CACHE_VERSION = `${instrumenterPackage.version}:1`;

let instrumenter: Instrumenter | undefined;
let instrumentedFiles = 0;

async function getInstrumenter(): Promise<Instrumenter> {
  if (instrumenter === undefined) {
    const { createInstrumenter } = await import("istanbul-lib-instrument");
    instrumenter = createInstrumenter({
      esModules: true,
      parserPlugins: ["typescript", "jsx"],
      coverageGlobalScope: "globalThis",
      coverageGlobalScopeFunc: false,
    });
  }
  return instrumenter;
}

async function instrument(path: string, code: string): Promise<string> {
  const key = Bun.hash(`${CACHE_VERSION}\0${path}\0${code}`).toString(36);
  const cachePath = join(CACHE_DIR, `${key}.ts`);
  const cached = Bun.file(cachePath);
  if (await cached.exists()) return cached.text();

  const instrumented = (await getInstrumenter()).instrumentSync(code, path);
  mkdirSync(CACHE_DIR, { recursive: true });
  // 並行して動く別の `bun test` が書きかけのファイルを読まないよう、書き終えてから置く。
  const temporaryPath = `${cachePath}.${process.pid}.tmp`;
  await Bun.write(temporaryPath, instrumented);
  renameSync(temporaryPath, cachePath);
  return instrumented;
}

function registerInstrumentation() {
  plugin({
    name: "istanbul-coverage",
    setup(build) {
      build.onLoad({ filter: /\/src\/.+\.[cm]?tsx?$/ }, async ({ path }) => {
        const code = await Bun.file(path).text();
        const loader = path.endsWith("x") ? "tsx" : "ts";
        if (!shouldInstrument(path, ROOT)) return { contents: code, loader };
        instrumentedFiles += 1;
        return { contents: await instrument(path, code), loader };
      });
    },
  });
}

function readCoverageData(): CoverageMapData | null {
  const data: unknown = Reflect.get(globalThis, "__coverage__");
  return isCoverageData(data) ? data : null;
}

// ワーカーごと(隔離するときはファイルごと)に、別のグローバルでこのファイルが読まれる。
// 書き出す名前は、グローバルごとに変える。
const FRAGMENT_ID = `${process.pid}-${crypto.randomUUID()}`;

// `bun test --parallel` では、1つのプロセスだけでは全体の数字が分からない。
// run.ts が渡したフォルダに書き出し、run.ts が合わせて判定する。
function writeCoverageFragment(dir: string) {
  mkdirSync(dir, { recursive: true });
  writeFragment(dir, FRAGMENT_ID, {
    instrumentedFiles,
    data: readCoverageData(),
  });
}

async function reportAndCheck() {
  const { evaluateCoverage, writeReports } = await import("./report");
  const { coverageMap, error } = evaluateCoverage(
    readCoverageData(),
    instrumentedFiles,
  );
  if (coverageMap !== undefined) await writeReports(coverageMap, REPORT_DIR);
  if (error !== undefined) {
    console.error(error);
    process.exitCode = 1;
  }
}

function finish() {
  const fragmentDir = process.env[FRAGMENT_DIR_ENV];
  if (fragmentDir !== undefined) return writeCoverageFragment(fragmentDir);
  if (process.env.BUN_TEST_WORKER_ID !== undefined) {
    // ワーカーの終了コードは、`bun test` の終了コードに届かない。
    // 渡し先が無いまま黙って通すと、検査が無効になるので、せめて目立たせる。
    // 文は1回の実行で1回だけ出す。親(コーディネーター)の番号を使った印のファイルを、最初に作れたワーカーだけが出す。
    const marker = join(tmpdir(), `afk-coverage-warning-${process.ppid}`);
    if (claimMarker(marker, Date.now())) {
      console.error(
        "Coverage is not checked: run the tests with `bun run test:parallel`",
      );
    }
    return;
  }
  return reportAndCheck();
}

// `COVERAGE=off bun test ...` で計測を外せる。
// `-t` などで一部のテストだけを流すと、下限を割って失敗するため。
if (process.env.COVERAGE !== "off") {
  registerInstrumentation();
  afterAll(finish);
}
