/**
 * テスト以外の検査を、まとめて流す道具。`bun run check` で動かす。
 *
 * 検査の一覧は `.afk-factory/config.json` の `checks` から読み、ここには持たない。
 * どれかが落ちても残りを最後まで流し、1つでも落ちたら終了コードを 1 にする。
 */

import { join } from "node:path";

import { parseRepoConfig } from "@/server/infrastructure/repo-config";

import { finalReport, statusLine } from "./report";
import { runChecks } from "./run";
import { selectChecks } from "./select";

const REPO_ROOT = join(import.meta.dir, "..", "..");

const read = parseRepoConfig(
  await Bun.file(join(REPO_ROOT, ".afk-factory", "config.json")).text(),
);
if (read.kind !== "present") {
  throw new Error(`.afk-factory/config.json is ${read.kind}.`);
}

const results = await runChecks(
  selectChecks(read.config.checks),
  REPO_ROOT,
  (result) => console.log(statusLine(result)),
);
console.log(finalReport(results));
// 長い出力をパイプへ書き切るため、process.exit は使わない。
if (results.some((result) => result.exitCode !== 0)) process.exitCode = 1;
