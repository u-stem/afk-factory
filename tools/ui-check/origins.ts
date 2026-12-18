/**
 * 見本の「ストア」と「ブログ」のリポジトリの origin を、一時フォルダに bare で作る。
 *
 * サーバーの git は、git の包み(`fakes.ts`)を通して、GitHub の代わりにここと話す。
 */

import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";

import { UI_CHECK_WORKFLOW } from "./fake-claude";
import type { Fakes } from "./fakes";
import {
  AWAITING_INPUT_CHECK_OUTPUT_PATH,
  awaitingInputTestOriginal,
  awaitingInputTestPaths,
} from "./stop-fixtures";

/** 1つの origin の中身。 */
type Origin = {
  readonly fullName: string;
  /** `.afk-factory/config.json` の検証のコマンド。null なら、設定のファイルを置かない。 */
  readonly check: string | null;
  /** 偽の claude の動き方(`ui-check-agent.json` の `mode`)。`sleep` は止められるまで待ち、`workflow` はワークフローを書き換え、`setup` は設定のファイルを足す。 */
  readonly mode: "commit" | "sleep" | "workflow" | "setup";
  /** 最初のコミットに足すファイル。鍵はリポジトリの直下からのパス。 */
  readonly files?: Readonly<Record<string, string>>;
};

/**
 * 「ストア」のリポジトリの origin。
 *
 * - store-web: 検証が通り、PR まで進む
 * - store-api: 検証が通らない。2回直させても通らず、`checks_failed` で入力待ちになる。題で見分け、失敗の見本だけは、偽の claude が結果を出さずに終わり、`agent_error` で失敗する(`stop-fixtures.ts`)
 *   - 検証は、出力のファイル(`AWAITING_INPUT_CHECK_OUTPUT_PATH`)があれば中身を出して失敗する。ない項目は、何も出さずに失敗する
 *   - 入力待ちの見本が書き換える、既存のテストのファイルを持つ
 * - store-admin: エージェントが止められるまで動き続ける。一時停止、中止、進行中の画面になる
 * - store-docs: 設定のファイルがない。リポジトリの行に、設定のファイルがないことの文が出る。初期設定の項目は足さない(追加のダイアログで、初期設定だけを選べる状態を撮る)
 * - store-site: 設定のファイルがない。初期設定の項目を足し、設定のファイルを足して PR まで通す(追加のダイアログで、初期設定が進んでいる状態も撮る)
 * - store-mobile: 登録の後に、偽の gh の置き場で権限を外す。push できない印が付く
 * - store-search: 設定のファイルはあるが、形が正しくない(`checks` が空)。着手できない印と、誤りの場所の並びが付く
 */
export const STORE_ORIGINS: readonly Origin[] = [
  { fullName: "acme/store-web", check: "true", mode: "commit" },
  {
    fullName: "acme/store-api",
    check: `if [ -f ${AWAITING_INPUT_CHECK_OUTPUT_PATH} ]; then cat ${AWAITING_INPUT_CHECK_OUTPUT_PATH}; fi; false`,
    mode: "commit",
    files: Object.fromEntries(
      awaitingInputTestPaths().map((path) => [
        path,
        awaitingInputTestOriginal(path),
      ]),
    ),
  },
  { fullName: "acme/store-admin", check: "true", mode: "sleep" },
  { fullName: "acme/store-docs", check: null, mode: "commit" },
  { fullName: "acme/store-mobile", check: "true", mode: "commit" },
  // 設定のファイルがなく、初期設定の項目が、設定のファイルを足して PR まで進む。設定は、origin の中で流して通るコマンドだけにする。
  { fullName: "acme/store-site", check: null, mode: "setup" },
  {
    fullName: "acme/store-search",
    check: null,
    mode: "commit",
    // JSON として読めるが、形が合わない。誤りの場所が `checks` の1つだけ出る。
    files: { ".afk-factory/config.json": '{"checks": []}\n' },
  },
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

/** 「ブログ」の拡張リポジトリ。見本の流れが、プロダクトに結ぶ(`SEED_PRODUCTS`)。 */
export const BLOG_EXTENSION = "acme/blog-kit";

/** 最初のプロダクトの拡張リポジトリ。中身が正しくない(`FIRST_EXTENSION_ORIGIN`)。 */
export const FIRST_EXTENSION = "acme/afk-kit";

/**
 * 「ブログ」のリポジトリの origin。どれも検証が通る。
 *
 * - blog-web、blog-api: 見本の流れは、着手しない。上にある store-admin の項目が、止められるまで動き続けるため。
 *   それでも置き場を作るのは、手で触ったときに、複製できないエラーがログに出続けないため
 * - blog-worker: 最初から `.github/workflows/ci.yml` を持つ。偽の claude がそれを書き換え、push の前に、ワークフローの変更で止まる
 * - blog-kit: 「ブログ」の拡張リポジトリ。作業するリポジトリには登録しない。中身は正しく(指示、skill、PR のテンプレート、フック)、「ブログ」の実行に、プロダクトの拡張として渡る
 *   置き場を作るのは、偽の gh が、置き場のあるリポジトリを候補に返すため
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
  {
    fullName: BLOG_EXTENSION,
    check: "true",
    mode: "commit",
    files: {
      "instructions.md":
        "コミットのメッセージは、変えた理由から書いてください。\n",
      "skills/changelog/SKILL.md":
        "---\nname: changelog\ndescription: Write a changelog entry for the change.\n---\n\nAdd one line to CHANGELOG.md.\n",
      "pr-template.md": "## 何を変えたか\n\n## 確かめたこと\n",
      // 実行ビットは付かないので、`sh` 越しに呼ぶ。偽の claude はフックを動かさないが、書き出しと記録の道は通る。
      "hooks/hooks.json": `${JSON.stringify(
        {
          hooks: {
            PreToolUse: [
              {
                matcher: "Bash",
                hooks: [
                  {
                    type: "command",
                    command: 'sh "${CLAUDE_PLUGIN_ROOT}/hooks/guard.sh"',
                  },
                ],
              },
            ],
          },
        },
        null,
        2,
      )}\n`,
      "hooks/guard.sh": "#!/bin/sh\n# 何も止めない、見本のフック。\nexit 0\n",
    },
  },
];

/**
 * 最初のプロダクト(リポジトリも作業項目もない)の拡張リポジトリの origin。
 *
 * 中身が正しくない。`mcp.json` が JSON として読めず、`skills/lint` に `SKILL.md` がない。
 * 設定の画面の拡張リポジトリの行に、中身が正しくない理由の帯と、悪いファイルの並びが写る。
 */
export const FIRST_EXTENSION_ORIGIN: Origin = {
  fullName: FIRST_EXTENSION,
  check: "true",
  mode: "commit",
  files: { "mcp.json": "{\n", "skills/lint/notes.md": "メモ\n" },
};

// 形は `src/server/infrastructure/repo-config.ts` の zod に合わせる。
function configText(check: string): string {
  return `${JSON.stringify({ checks: [{ name: "test", run: check }] }, null, 2)}\n`;
}

// origin に書くコミットの日時。作者と中身は決まっているので、日時も決めると、コミットの SHA が撮るたびに変わらない。
// 画面に出る SHA(レビュー結果の「レビューした版」)は、画像に残るため。
const COMMIT_DATE = "2026-12-01T00:00:00Z";

// 標準出力(末尾の改行を除く)を返す。
async function git(fakes: Fakes, args: readonly string[]): Promise<string> {
  // 包みを通し、利用者の git の設定を読ませない。
  const child = Bun.spawn([join(fakes.bin, "git"), ...args], {
    env: {
      ...process.env,
      GIT_AUTHOR_DATE: COMMIT_DATE,
      GIT_COMMITTER_DATE: COMMIT_DATE,
    },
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
 * 「ストア」と「ブログ」と最初のプロダクトの拡張リポジトリの origin をすべて作る。
 *
 * @param fakes 書き出した偽物。origin は `fakes.origins` に置く。
 */
export async function createOrigins(fakes: Fakes): Promise<void> {
  for (const origin of [
    ...STORE_ORIGINS,
    ...BLOG_ORIGINS,
    FIRST_EXTENSION_ORIGIN,
  ]) {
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
  const tip = await git(fakes, [gitDir, "rev-parse", ref]);
  const tree = await git(fakes, [gitDir, "rev-parse", `${tip}^{tree}`]);
  const commit = await git(fakes, [
    gitDir,
    "commit-tree",
    tree,
    "-p",
    tip,
    "-m",
    "Add a note",
  ]);
  await git(fakes, [gitDir, "update-ref", ref, commit]);
}

/**
 * origin の PR の参照(`refs/pull/<番号>/head`)を、既定のブランチの先頭に1つのコミットを足したものとして書く。レビューする PR の代わり。
 *
 * 中身は変えず、先頭と同じ木で足す。PR の番号ごとに、別のコミットになるよう、番号をメッセージに書く。
 *
 * @param fakes 書き出した偽物。origin は `fakes.origins` にある。
 * @param fullName 書く origin の `owner/name`。
 * @param prNumber PR の番号。
 * @returns 書いたコミット。偽の gh が、PR の先頭として答える。
 */
export async function addPullRequestRef(
  fakes: Fakes,
  fullName: string,
  prNumber: number,
): Promise<string> {
  const gitDir = `--git-dir=${join(fakes.origins, `${fullName}.git`)}`;
  const tip = await git(fakes, [gitDir, "rev-parse", "refs/heads/main"]);
  const tree = await git(fakes, [gitDir, "rev-parse", `${tip}^{tree}`]);
  const commit = await git(fakes, [
    gitDir,
    "commit-tree",
    tree,
    "-p",
    tip,
    "-m",
    `Pull request ${prNumber}`,
  ]);
  await git(fakes, [
    gitDir,
    "update-ref",
    `refs/pull/${prNumber}/head`,
    commit,
  ]);
  return commit;
}

/**
 * origin の PR の参照(`refs/pull/<番号>/head`)が指すコミットを読む。ファクトリーが作った PR の先頭として使う。
 *
 * 偽の gh は、PR を作るときに、`--head` のブランチの先を参照に書く。ファクトリーが push した最後のコミットと同じになる。
 *
 * @param fakes 書き出した偽物。origin は `fakes.origins` にある。
 * @param fullName 読む origin の `owner/name`。
 * @param prNumber PR の番号。
 * @returns 参照が指すコミット。
 */
export async function readPullRequestRef(
  fakes: Fakes,
  fullName: string,
  prNumber: number,
): Promise<string> {
  const gitDir = `--git-dir=${join(fakes.origins, `${fullName}.git`)}`;
  return git(fakes, [gitDir, "rev-parse", `refs/pull/${prNumber}/head`]);
}

/**
 * origin のブランチを、元の履歴を含まない1つのコミットに書き換える。人が履歴を書き換えた状態の代わり。
 *
 * サーバーの修正の実行は、PR のブランチが作業を始めたコミットを含まなくなると、エージェントを起こさずに `branch_diverged` で失敗にする。
 * コミットは空の木で、親を持たない。
 *
 * @param fakes 書き出した偽物。origin は `fakes.origins` にある。
 * @param fullName 書き換える origin の `owner/name`。
 * @param branch 書き換えるブランチの名前。
 */
export async function divergeBranch(
  fakes: Fakes,
  fullName: string,
  branch: string,
): Promise<void> {
  const gitDir = `--git-dir=${join(fakes.origins, `${fullName}.git`)}`;
  const tree = await git(fakes, [
    gitDir,
    "hash-object",
    "-w",
    "-t",
    "tree",
    "/dev/null",
  ]);
  const commit = await git(fakes, [
    gitDir,
    "commit-tree",
    tree,
    "-m",
    "Rewrite the history",
  ]);
  await git(fakes, [gitDir, "update-ref", `refs/heads/${branch}`, commit]);
}
