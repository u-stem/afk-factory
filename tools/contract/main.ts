/**
 * 本物の GitHub との契約の確かめ。`bun run contract` で動かす。CI と `test:parallel` では流さない。
 *
 * 利用者の `gh` のログインで、ファクトリーが使う読み出しを、本物のアダプターで公開のデータに流し、
 * 答えの形を、偽の gh の答えと比べる。書く呼び出しはしない(`rules.ts`)。
 * 決まりと、いつ流すかは docs/development/testing.md の「本物の GitHub との契約」にある。
 *
 * 引数は、どれも省ける。
 * `--repo <owner/name>` `--pr <番号>` `--issue <番号>` `--admin-repo <owner/name>`
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { createReadAdapters } from "./adapters";
import { discoverPicks, type Wanted } from "./discover";
import { createFakeWorld } from "./fake-world";
import { type Picks, runPlan } from "./plan";
import { collectReadQueries } from "./queries";
import { buildReport } from "./report";
import { createReadRunner, placeGuard, type ReadResult } from "./run-reads";
import { installSchemaRecorder } from "./schema-issues";

// 公開で、PR も Issue も多いリポジトリ。
const DEFAULT_REPOSITORY = "cli/cli";

function readWanted(): Wanted {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      repo: { type: "string" },
      pr: { type: "string" },
      issue: { type: "string" },
      "admin-repo": { type: "string" },
    },
  });
  const numberOf = (value: string | undefined) =>
    value === undefined ? undefined : Number(value);
  return {
    repository: values.repo ?? DEFAULT_REPOSITORY,
    adminRepository: values["admin-repo"],
    pullRequest: numberOf(values.pr),
    issue: numberOf(values.issue),
  };
}

// 中継ぎを置いて、読み出しの並びを流す。
async function runAgainst(
  folder: string,
  gh: string,
  picksOf: (adapters: ReturnType<typeof createReadAdapters>) => Promise<Picks>,
): Promise<readonly ReadResult[]> {
  const guard = placeGuard(folder, gh);
  const adapters = createReadAdapters({
    command: guard.command,
    workDir: folder,
  });
  const picks = await picksOf(adapters);
  // 対象を選ぶ間の呼び出しは、結果に入れない。
  rmSync(guard.captureDir, { recursive: true, force: true });
  placeGuard(folder, gh);
  const runner = createReadRunner(guard.captureDir);
  await runPlan(adapters, guard.command, picks, runner);
  return runner.results;
}

async function main(): Promise<number> {
  const wanted = readWanted();
  const gh = Bun.which("gh");
  if (gh === null) throw new Error("gh is not on the PATH");
  if (!installSchemaRecorder()) {
    console.error(
      "The schema paths of failures cannot be recorded with this zod",
    );
  }
  const queries = await collectReadQueries();
  // 控えは、他人の文と、利用者の非公開の名前を含むので、持ち主だけが読める一時フォルダに置いて、必ず消す。
  const root = mkdtempSync(join(tmpdir(), "afk-contract-"));
  try {
    const world = await createFakeWorld(join(root, "fake-world"));
    const fake = await runAgainst(
      join(root, "fake"),
      world.gh,
      async () => world.picks,
    );
    const real = await runAgainst(join(root, "real"), gh, async (adapters) => {
      const picks = await discoverPicks(adapters, wanted);
      console.log(
        `Reading ${picks.repository}: pull requests #${picks.pullRequest} and #${picks.mergedPullRequest}, issue #${picks.issue}\n`,
      );
      return picks;
    });
    const report = buildReport({
      real,
      fake,
      nameOfQuery: queries.nameOf,
      queryNames: queries.names,
    });
    console.log(report.text);
    return report.failed ? 1 : 0;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

process.exitCode = await main();
