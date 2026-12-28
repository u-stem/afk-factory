/**
 * 見本の「ストア」と「ブログ」のリポジトリの origin を、一時フォルダに bare で作る。
 *
 * サーバーの git は、git の包み(`fakes.ts`)を通して、GitHub の代わりにここと話す。
 */

import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";

import type { ScheduledCheckRegistration } from "@/server/domain/scheduled-check";

import type { Fakes } from "./fakes";

/** 1つの origin の中身。 */
type Origin = {
  readonly fullName: string;
  /** `.afk-factory/config.json` の検証のコマンド。null なら、設定のファイルを置かない。 */
  readonly check: string | null;
  /** 設定に置く、録画のコマンド(`recording`)。省くと、キーを置かない。 */
  readonly recording?: string;
  /** 設定に置く、定期の確認の登録(`scheduledChecks`)。省くと、キーを置かない。 */
  readonly scheduledChecks?: readonly ScheduledCheckRegistration[];
  /** 偽の claude の動き方(`fake-agent.json` の `mode`)。`sleep` は止められるまで待つ。 */
  readonly mode: "commit" | "sleep";
  /** 最初のコミットに足すファイル。鍵はリポジトリの直下からのパス。 */
  readonly files?: Readonly<Record<string, string>>;
};

// 定期の確認の登録。名前は、流し方の見本(`tools/showcase/products.ts` の `SCHEDULED_CHECKS`)と合わせる。
const STORE_WEB_SCHEDULED_CHECKS: readonly ScheduledCheckRegistration[] = [
  {
    name: "依存の脆弱性",
    run: "bun audit",
    prompt: "脆弱性のある依存を、直った版へ上げてください。",
  },
  // ネットワークを使わずに、すぐ成功する。「すぐに流す」を確かめるテストが流す。
  {
    name: "行末の空白",
    run: "git diff --check HEAD",
    prompt: "行末の空白を消してください。",
  },
  {
    name: "決済の API との契約",
    run: "bun run contract --provider payments --strict",
    prompt: "食い違いを直し、偽物の応答も本物に合わせてください。",
  },
  {
    name: "リンク切れ",
    run: "bun run check:links",
    prompt: "切れたリンクを、今の URL に直してください。",
  },
];

// 「ストア」にも、同じ名前の確認がある。一覧で、プロダクトとリポジトリで見分ける様子を見せる。
const BLOG_WEB_SCHEDULED_CHECKS: readonly ScheduledCheckRegistration[] = [
  {
    name: "リンク切れ",
    run: "bun run check:links",
    prompt: "記事の切れたリンクを、今の URL に直してください。",
  },
];

/**
 * 「ストア」のリポジトリの origin。
 *
 * - store-web: 検証が通り、PR まで進む。設定に `recording` があり、追加と編集のダイアログに「録画を残す」の欄が出る。定期の確認の登録も持つ
 * - store-api: 検証が通らない。着手したタスクは、`checks_failed` で入力待ちになる(`stop-fixtures.ts`)
 * - store-admin: エージェントが止められるまで動き続ける。一時停止、中止、進行中の画面になる
 * - store-docs: 設定のファイルがない。リポジトリの行に、設定のファイルがないことの文が出る。初期設定のタスクは足さない(追加のダイアログで、初期設定だけを選べる状態を見せる)
 * - store-site: 設定のファイルがない。初期設定のタスクの見本が使う
 * - store-mobile: 登録の後に、偽の gh の置き場で権限を外す。push できない印が付く
 * - store-search: 設定のファイルはあるが、形が正しくない(`checks` が空)。着手できない印と、誤りの場所の並びが付く
 */
export const STORE_ORIGINS: readonly Origin[] = [
  {
    fullName: "acme/store-web",
    check: "true",
    recording: "true",
    scheduledChecks: STORE_WEB_SCHEDULED_CHECKS,
    mode: "commit",
  },
  {
    fullName: "acme/store-api",
    check: "false",
    mode: "commit",
  },
  { fullName: "acme/store-admin", check: "true", mode: "sleep" },
  { fullName: "acme/store-docs", check: null, mode: "commit" },
  { fullName: "acme/store-mobile", check: "true", mode: "commit" },
  { fullName: "acme/store-site", check: null, mode: "commit" },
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

/** 「ブログ」の拡張リポジトリ。見本が、プロダクトに結ぶ(`SEED_PRODUCTS`)。 */
export const BLOG_EXTENSION = "acme/blog-kit";

/** 最初のプロダクトの拡張リポジトリ。中身が正しくない(`FIRST_EXTENSION_ORIGIN`)。 */
export const FIRST_EXTENSION = "acme/afk-kit";

/**
 * 「ブログ」のリポジトリの origin。どれも検証が通る。
 *
 * - blog-web、blog-api: 見本は、着手しない。上にある store-admin のタスクが、止められるまで動き続けるため。
 *   それでも置き場を作るのは、手で触ったときに、複製できないエラーがログに出続けないため
 *   blog-web は、定期の確認の登録を1つ持つ
 * - blog-worker: 最初から `.github/workflows/ci.yml` を持つ。CI のファイルの変更で止まったタスクの見本は、`tools/showcase/ci-files.ts` が作る
 * - blog-kit: 「ブログ」の拡張リポジトリ。作業するリポジトリには登録しない。中身は正しく(指示、skill、PR のテンプレート、フック)、「ブログ」の実行に、プロダクトの拡張として渡る
 *   置き場を作るのは、偽の gh が、置き場のあるリポジトリを候補に返すため
 */
const BLOG_ORIGINS: readonly Origin[] = [
  {
    fullName: "acme/blog-web",
    check: "true",
    scheduledChecks: BLOG_WEB_SCHEDULED_CHECKS,
    mode: "commit",
  },
  { fullName: "acme/blog-api", check: "true", mode: "commit" },
  {
    fullName: "acme/blog-worker",
    check: "true",
    mode: "commit",
    files: { ".github/workflows/ci.yml": BLOG_WORKER_WORKFLOW },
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
      "pr-template.md": "## 配備への影響\n",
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
 * 最初のプロダクト(リポジトリもタスクもない)の拡張リポジトリの origin。
 *
 * 中身が正しくない。`mcp.json` が JSON として読めず、`skills/lint` に `SKILL.md` がない。
 * 設定の画面の拡張リポジトリの行に、中身が正しくない理由の帯と、悪いファイルの並びが写る。
 */
const FIRST_EXTENSION_ORIGIN: Origin = {
  fullName: FIRST_EXTENSION,
  check: "true",
  mode: "commit",
  files: { "mcp.json": "{\n", "skills/lint/notes.md": "メモ\n" },
};

// 形は `src/server/infrastructure/repo-config.ts` の zod に合わせる。
function configText(
  check: string,
  { recording, scheduledChecks }: Pick<Origin, "recording" | "scheduledChecks">,
): string {
  const config = {
    checks: [{ name: "test", run: check }],
    ...(recording === undefined ? {} : { recording: { run: recording } }),
    ...(scheduledChecks === undefined ? {} : { scheduledChecks }),
  };
  return `${JSON.stringify(config, null, 2)}\n`;
}

// origin に書くコミットの日時。作者と中身は決まっているので、日時も決めると、コミットの SHA が起動のたびに変わらない。
// 画面に出る SHA(レビュー結果の「レビューした版」)が、毎回同じになるため。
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
      join(work, "fake-agent.json"),
      `${JSON.stringify({ mode: origin.mode })}\n`,
    );
    if (origin.check !== null) {
      await Bun.write(
        join(work, ".afk-factory", "config.json"),
        configText(origin.check, origin),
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
 * origin の既定のブランチに、ファイルを書くコミットを足す。e2e が、テストごとに、リポジトリの設定を変えるのに使う。
 *
 * @param fakes 書き出した偽物。origin は `fakes.origins` にある。
 * @param fullName 変える origin の `owner/name`。
 * @param files 書くファイル。鍵はリポジトリの直下からのパス。
 */
export async function commitToOrigin(
  fakes: Fakes,
  fullName: string,
  files: Readonly<Record<string, string>>,
): Promise<void> {
  const origin = join(fakes.origins, `${fullName}.git`);
  const work = await mkdtemp(join(fakes.origins, ".work-"));
  try {
    await git(fakes, ["clone", "--quiet", origin, work]);
    for (const [path, content] of Object.entries(files)) {
      await Bun.write(join(work, path), content);
    }
    await git(fakes, ["-C", work, "add", "--all"]);
    await git(fakes, ["-C", work, "commit", "--quiet", "-m", "Change files"]);
    await git(fakes, ["-C", work, "push", "--quiet", "origin", "main"]);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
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
