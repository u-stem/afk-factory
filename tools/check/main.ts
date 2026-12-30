/**
 * テスト以外の検査を、まとめて流す道具。`bun run check` で動かす。
 *
 * 検査の一覧は `.afktory/config.json` の `checks` から読み、ここには持たない。
 * どれかが落ちても残りを最後まで流し、1つでも落ちたら終了コードを 1 にする。
 */

import { join } from "node:path";

import { enterHeavyRun } from "@tools/run-queue/heavy-run";

import { CONFIG_PATH } from "@/server/domain/config-rules";
import { parseRepoConfig } from "@/server/infrastructure/repo-config";

import { finalReport, invalidConfigMessage, statusLine } from "./report";
import { runChecks } from "./run";
import { selectChecks } from "./select";

// `bun run` は、package.json のあるフォルダで動かす。テストは、一時フォルダで動かす。
const root = process.cwd();

const file = Bun.file(join(root, CONFIG_PATH));
const read = parseRepoConfig(
  (await file.exists()) ? await file.text() : undefined,
);
if (read.kind !== "present") {
  throw new Error(
    read.kind === "invalid"
      ? invalidConfigMessage(read.issues)
      : `${CONFIG_PATH} is missing.`,
  );
}

const checks = selectChecks(read.config.checks);
// 型検査などは、1つの作業のフォルダの分だけで、多くのコアとメモリを使う。重なると、テストまで時間切れになる。
const lease = await enterHeavyRun({ label: "bun run check", lane: "check" });
const results = await runChecks(checks, root, (result) =>
  console.log(statusLine(result)),
);
lease.release();
console.log(finalReport(results));
// 長い出力をパイプへ書き切るため、process.exit は使わない。
if (results.some((result) => result.exitCode !== 0)) process.exitCode = 1;
