/**
 * 見本の「ストア」と「ブログ」のリポジトリの origin を、一時フォルダに bare で作る。
 *
 * サーバーの git は、git の包み(`fakes.ts`)を通して、GitHub の代わりにここと話す。
 */

import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";

import { UI_CHECK_WORKFLOW } from "./fake-claude";
import type { Fakes } from "./fakes";

/** 1つの origin の中身。 */
type Origin = {
  readonly fullName: string;
  /** `.afk-factory/config.json` の検証のコマンド。null なら、設定のファイルを置かない。 */
  readonly check: string | null;
  /** 偽の claude の動き方(`ui-check-agent.json` の `mode`)。`sleep` は止められるまで待ち、`workflow` はワークフローを書き換える。 */
  readonly mode: "commit" | "sleep" | "workflow";
  /** 最初のコミットに足すファイル。鍵はリポジトリの直下からのパス。 */
  readonly files?: Readonly<Record<string, string>>;
};

/**
 * 「ストア」のリポジトリの origin。
 *
 * - store-web: 検証が通り、PR まで進む
 * - store-api: 検証が通らない。2回直させても通らず、`checks_failed` で失敗する
 * - store-admin: エージェントが止められるまで動き続ける。一時停止、中止、進行中の画面になる
 * - store-docs: 設定のファイルがなく、着手できない印が付く
 * - store-mobile: 登録の後に、偽の gh の置き場で権限を外す。push できない印が付く
 */
export const STORE_ORIGINS: readonly Origin[] = [
  { fullName: "acme/store-web", check: "true", mode: "commit" },
  { fullName: "acme/store-api", check: "false", mode: "commit" },
  { fullName: "acme/store-admin", check: "true", mode: "sleep" },
  { fullName: "acme/store-docs", check: null, mode: "commit" },
  { fullName: "acme/store-mobile", check: "true", mode: "commit" },
];

// blog-worker が最初から持つワークフロー。`push` と `pull_request` で動き、既定のブランチの立場では動かない。
const BLOG_WORKER_WORKFLOW = [
  "name: ci",
  "on:",
  "  push:",
  "    branches: [main]",
  "  pull_request:",
  "jobs:",
  "  test:",
  "    runs-on: ubuntu-latest",
  "    steps:",
  "      - uses: actions/checkout@v4",
  "      - run: bun test",
  "",
].join("\n");

/**
 * 「ブログ」のリポジトリの origin。どれも検証が通る。
 *
 * - blog-web、blog-api: 見本の流れは、着手しない。上にある store-admin の項目が、止められるまで動き続けるため。
 *   それでも置き場を作るのは、手で触ったときに、複製できないエラーがログに出続けないため
 * - blog-worker: 最初から `.github/workflows/ci.yml` を持つ。偽の claude がそれを書き換え、push の前に、ワークフローの変更で止まる
 */
export const BLOG_ORIGINS: readonly Origin[] = [
  { fullName: "acme/blog-web", check: "true", mode: "commit" },
  { fullName: "acme/blog-api", check: "true", mode: "commit" },
  {
    fullName: "acme/blog-worker",
    check: "true",
    mode: "workflow",
    files: { [UI_CHECK_WORKFLOW]: BLOG_WORKER_WORKFLOW },
  },
];

// 形は `src/server/infrastructure/repo-config.ts` の zod に合わせる。
function configText(check: string): string {
  return `${JSON.stringify({ checks: [{ name: "test", run: check }] }, null, 2)}\n`;
}

async function git(fakes: Fakes, args: readonly string[]): Promise<void> {
  // 包みを通し、利用者の git の設定を読ませない。
  const child = Bun.spawn([join(fakes.bin, "git"), ...args], {
    stdout: "ignore",
    stderr: "pipe",
  });
  const [code, stderr] = await Promise.all([
    child.exited,
    new Response(child.stderr).text(),
  ]);
  if (code !== 0) throw new Error(`git ${args.join(" ")} failed: ${stderr}`);
}

async function createOrigin(fakes: Fakes, origin: Origin): Promise<void> {
  const work = await mkdtemp(join(fakes.origins, ".work-"));
  try {
    const name = origin.fullName.split("/").at(-1) ?? origin.fullName;
    await Bun.write(join(work, "README.md"), `# ${name}\n`);
    await Bun.write(
      join(work, "ui-check-agent.json"),
      `${JSON.stringify({ mode: origin.mode })}\n`,
    );
    if (origin.check !== null) {
      await Bun.write(
        join(work, ".afk-factory", "config.json"),
        configText(origin.check),
      );
    }
    for (const [path, content] of Object.entries(origin.files ?? {})) {
      await Bun.write(join(work, path), content);
    }
    await git(fakes, ["init", "--quiet", "--initial-branch=main", work]);
    await git(fakes, ["-C", work, "add", "--all"]);
    await git(fakes, ["-C", work, "commit", "--quiet", "-m", "Initial commit"]);
    await git(fakes, [
      "clone",
      "--quiet",
      "--bare",
      work,
      join(fakes.origins, `${origin.fullName}.git`),
    ]);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/**
 * 「ストア」と「ブログ」の origin をすべて作る。
 *
 * @param fakes 書き出した偽物。origin は `fakes.origins` に置く。
 */
export async function createOrigins(fakes: Fakes): Promise<void> {
  for (const origin of [...STORE_ORIGINS, ...BLOG_ORIGINS]) {
    await createOrigin(fakes, origin);
  }
}

/**
 * origin の PR の参照(`refs/pull/<番号>/head`)に、末尾の行(Co-Authored-By)のないコミットを1つ足す。人が PR に足したコミットの代わり。
 *
 * サーバーは、PR のマージを取り込むときに、この参照を読んで人のコミットを数える。
 * 中身は変えず、前のコミットと同じ木で足す。数えるのに中身は要らないため。
 *
 * @param fakes 書き出した偽物。origin は `fakes.origins` にある。
 * @param fullName 足す origin の `owner/name`。
 * @param prNumber 足す PR の番号。偽の gh が参照を書いてあること。
 */
export async function addHumanCommit(
  fakes: Fakes,
  fullName: string,
  prNumber: number,
): Promise<void> {
  const ref = `refs/pull/${prNumber}/head`;
  const gitDir = `--git-dir=${join(fakes.origins, `${fullName}.git`)}`;
  const read = async (args: readonly string[]) => {
    const child = Bun.spawn([join(fakes.bin, "git"), gitDir, ...args], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const [code, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    if (code !== 0) throw new Error(`git ${args.join(" ")} failed: ${stderr}`);
    return stdout.trim();
  };
  const tip = await read(["rev-parse", ref]);
  const tree = await read(["rev-parse", `${tip}^{tree}`]);
  const commit = await read([
    "commit-tree",
    tree,
    "-p",
    tip,
    "-m",
    "Add a note",
  ]);
  await git(fakes, [gitDir, "update-ref", ref, commit]);
}
