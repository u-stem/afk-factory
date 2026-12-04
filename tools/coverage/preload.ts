// Bun 標準のカバレッジは分岐を測れないので、istanbul で測って下限を検査する。
// 仕組みと、実行時間を抑える工夫は docs/development/testing.md にある。

import { afterAll } from "bun:test";
import { mkdirSync, renameSync } from "node:fs";
import { join, resolve } from "node:path";

import { plugin } from "bun";
import type { CoverageMapData } from "istanbul-lib-coverage";
import type { Instrumenter } from "istanbul-lib-instrument";
import instrumenterPackage from "istanbul-lib-instrument/package.json";

import { findShortfalls, MINIMUM_PCT, shouldInstrument } from "./policy";

const ROOT = resolve(import.meta.dir, "../..");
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

function isCoverageData(value: unknown): value is CoverageMapData {
  return typeof value === "object" && value !== null;
}

async function reportAndCheck() {
  const data: unknown = Reflect.get(globalThis, "__coverage__");
  if (!isCoverageData(data)) {
    // 埋め込んだのにデータが無いなら、埋め込んだコードが記録していない。
    // 黙って通すと 100% の検査が無効になるので、失敗させる。
    if (instrumentedFiles > 0) {
      console.error("Coverage data is missing: instrumentation did not run");
      process.exitCode = 1;
    }
    return;
  }

  const [{ createCoverageMap }, { createContext }, reports] = await Promise.all(
    [
      import("istanbul-lib-coverage"),
      import("istanbul-lib-report"),
      import("istanbul-reports"),
    ],
  );
  const coverageMap = createCoverageMap(data);
  const context = createContext({ dir: REPORT_DIR, coverageMap });
  reports.create("text", { skipFull: true }).execute(context);
  reports.create("text-summary").execute(context);
  // 書き出しは数ミリ秒で済むので、毎回出す。
  reports.create("html").execute(context);
  reports.create("lcovonly").execute(context);

  const { statements, branches, functions, lines } =
    coverageMap.getCoverageSummary();
  const shortfalls = findShortfalls(
    { statements, branches, functions, lines },
    MINIMUM_PCT,
  );
  if (shortfalls.length > 0) {
    const list = shortfalls.map((s) => `${s.metric} ${s.pct}%`).join(", ");
    console.error(`Coverage is below ${MINIMUM_PCT}%: ${list}`);
    process.exitCode = 1;
  }
}

// `COVERAGE=off bun test ...` で計測を外せる。
// `-t` などで一部のテストだけを流すと、下限を割って失敗するため。
if (process.env.COVERAGE !== "off") {
  registerInstrumentation();
  afterAll(reportAndCheck);
}
