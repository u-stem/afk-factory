// `bun test --parallel` を流し、ワーカーごとの計測データを1つに合わせて、下限を判定する。
// `bun run test:parallel` から動く。引数は `bun test` にそのまま渡す。
// 理由と仕組みは docs/development/testing.md にある。

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

import { FRAGMENT_DIR_ENV } from "./fragment";
import { mergeFragments, readFragments } from "./merge";
import { evaluateCoverage, writeReports } from "./report";

const ROOT = resolve(import.meta.dir, "../..");
const FRAGMENTS_PARENT = join(ROOT, "node_modules/.cache/coverage-fragments");
const REPORT_DIR = join(ROOT, "coverage");

async function main(): Promise<number> {
  mkdirSync(FRAGMENTS_PARENT, { recursive: true });
  // 実行ごとに新しいフォルダを使う。前の実行や、並行して動く別の実行のデータが混ざらないようにする。
  const fragmentDir = mkdtempSync(join(FRAGMENTS_PARENT, "run-"));
  try {
    const child = Bun.spawn(
      [
        process.execPath,
        "test",
        "--parallel",
        "--pass-with-no-tests",
        ...process.argv.slice(2),
      ],
      {
        cwd: ROOT,
        stdio: ["inherit", "inherit", "inherit"],
        env: { ...process.env, [FRAGMENT_DIR_ENV]: fragmentDir },
      },
    );
    const testExitCode = await child.exited;

    // `COVERAGE=off` のときは、ワーカーが何も書かないので、判定しない。
    if (process.env.COVERAGE === "off") return testExitCode;

    const { data, instrumentedFiles } = mergeFragments(
      readFragments(fragmentDir),
    );
    const { coverageMap, error } = evaluateCoverage(data, instrumentedFiles);
    if (coverageMap !== undefined) await writeReports(coverageMap, REPORT_DIR);
    if (error !== undefined) {
      console.error(error);
      return testExitCode === 0 ? 1 : testExitCode;
    }
    return testExitCode;
  } finally {
    rmSync(fragmentDir, { recursive: true, force: true });
  }
}

process.exitCode = await main();
