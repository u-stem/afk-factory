/**
 * 本物の GitHub との契約の確かめ。`bun run contract` で動かす。CI と `test:parallel` では流さない。
 *
 * 利用者の `gh` のログインで、ファクトリーが使う読み出しを、本物のアダプターで流し、
 * 答えの形を、偽の gh の答えと比べる。書く呼び出しはしない(`rules.ts`)。
 * PR と Issue は公開のリポジトリを読むが、利用者のログイン名と、非公開を含むリポジトリの一覧も読む。
 * 出すのは形と、読むリポジトリの名前と、PR と Issue の番号だけである。
 * 決まりと、いつ流すかは docs/development/testing.md の「本物の GitHub との契約」にある。
 *
 * 引数は、どれも省ける。
 * `--repo <owner/name>` `--pr <番号>` `--issue <番号>` `--admin-repo <owner/name>`
 *
 * 定期の確認でも流せるよう、直すものがあるときだけ 1 で終わり、読めなかっただけのときは 75 で終わる(`EXIT_CODES`)。
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

import {
  createProcessRegistry,
  type ProcessRegistry,
} from "@/server/infrastructure/process/process-registry";

import { createReadAdapters } from "./adapters";
import { discoverPicks, recordedReads, type Wanted } from "./discover";
import { createFakeWorld } from "./fake-world";
import { type Picks, runPlan } from "./plan";
import { collectReadQueries } from "./queries";
import { buildReport, conclude, failureLines, type Verdict } from "./report";
import { createReadRunner, placeGuard } from "./run-reads";
import { installSchemaRecorder } from "./schema-issues";

// 公開で、PR も Issue も多いリポジトリ。
const DEFAULT_REPOSITORY = "cli/cli";

// 控えを消してから終わるシグナルと、その終了コード(シェルの慣例の 128 + シグナルの番号)。
const SIGNAL_EXIT_CODES = [
  ["SIGHUP", 129],
  ["SIGINT", 130],
  ["SIGTERM", 143],
] as const;

// シグナルで終わるときは `finally` が動かないので、ここで gh を止めて、控えを消す。
// gh は別のプロセスグループで動くので、シグナルは届かない。
function removeOnSignals(folder: string, registry: ProcessRegistry): void {
  for (const [signal, exitCode] of SIGNAL_EXIT_CODES) {
    process.on(signal, () => {
      registry.stopAll();
      rmSync(folder, { recursive: true, force: true });
      process.exit(exitCode);
    });
  }
}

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

// 結論ごとの終了コード。75 は、定期の確認が「確かめられなかった」と読む(docs/reference/scheduled-checks.md)。
const EXIT_CODES = {
  passed: 0,
  problem: 1,
  unverified: 75,
} as const satisfies Record<Verdict, number>;

// シェルが、コマンドを見つけられないときの終了コード。
const EXIT_GH_MISSING = 127;

// 中継ぎと、それを gh として動かすアダプターと、結果を控える道具を作る。
function readerOf(
  folder: string,
  gh: string,
  options: {
    readonly registry: ProcessRegistry;
    readonly log: (message: string) => void;
  },
) {
  const guard = placeGuard(folder, gh);
  const adapters = createReadAdapters({
    command: guard.command,
    workDir: folder,
    ...options,
  });
  return { adapters, newRunner: () => createReadRunner(guard.captureDir) };
}

// 対象を選ぶ。選べなければ、理由を返す。
async function choose(
  ...args: Parameters<typeof discoverPicks>
): Promise<{ readonly picks: Picks } | { readonly problem: string }> {
  try {
    return { picks: await discoverPicks(...args) };
  } catch (error) {
    return { problem: error instanceof Error ? error.message : String(error) };
  }
}

async function main(): Promise<number> {
  const wanted = readWanted();
  // 定期の確認の中では、確かに直すものだけを出す。毎回変わる行があると、同じ問題かを見分けられないため。
  const scheduled = (process.env["AFK_SCHEDULED_CHECK"] ?? "") !== "";
  const say = scheduled ? () => {} : console.log;
  const log = scheduled ? () => {} : console.error;
  const gh = Bun.which("gh");
  if (gh === null) {
    console.error("gh is not on the PATH");
    return EXIT_GH_MISSING;
  }
  if (!installSchemaRecorder()) {
    console.error(
      "The schema paths of failures cannot be recorded with this zod",
    );
  }
  const queries = await collectReadQueries();
  // 控えは、他人の文と、利用者の非公開の名前を含むので、持ち主だけが読める一時フォルダに置いて、必ず消す。
  // `mkdtemp` は、持ち主だけが読める権限(0700)で作る。
  const root = mkdtempSync(join(tmpdir(), "afk-contract-"));
  const registry = createProcessRegistry();
  removeOnSignals(root, registry);
  try {
    const world = await createFakeWorld(join(root, "fake-world"));
    const options = { registry, log };
    const fakeReader = readerOf(join(root, "fake"), world.gh, options);
    const fake = fakeReader.newRunner();
    await runPlan(fakeReader.adapters, world.picks, fake);

    const realReader = readerOf(join(root, "real"), gh, options);
    // 対象を選ぶ間の呼び出しは、形を比べる結果に入れない。
    const discover = realReader.newRunner();
    const real = realReader.newRunner();
    const chosen = await choose(
      recordedReads(realReader.adapters, discover),
      wanted,
    );
    let wrongFakes: readonly string[] = [];
    if ("picks" in chosen) {
      const { picks } = chosen;
      say(
        `Reading ${picks.repository}: pull requests #${picks.pullRequest} and #${picks.mergedPullRequest}, issue #${picks.issue}\n`,
      );
      await runPlan(realReader.adapters, picks, real);
      const report = buildReport({
        real: real.results,
        fake: fake.results,
        nameOfQuery: queries.nameOf,
        queryNames: queries.names,
      });
      say(report.text);
      const skipped = failureLines(discover.results);
      if (skipped.length > 0) {
        say(["\nWhile choosing what to read:", ...skipped].join("\n"));
      }
      ({ wrongFakes } = report);
    } else {
      say(
        [
          `Could not choose what to read: ${chosen.problem}`,
          ...failureLines([...discover.results, ...fake.results]),
        ].join("\n"),
      );
    }
    const { verdict, problems } = conclude({
      discovered: discover.results,
      picked: "picks" in chosen,
      real: real.results,
      fake: fake.results,
      wrongFakes,
    });
    if (problems.length > 0) {
      say("\nTo repair:");
      console.log(problems.join("\n"));
    }
    return EXIT_CODES[verdict];
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

process.exitCode = await main();
