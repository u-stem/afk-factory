/**
 * CI のファイルの変更で止まったタスクの見本。
 *
 * 状況のタブの「ワークフローの変更」の節は、画面を開くたびに、サーバーが複製(bare)から差分を読んで出す。
 * そのため、行を書くだけでなく、データの置き場の `repos/` に、2つのコミットを持つ複製を作る。
 * - 着手のコミット: README と、既存のワークフロー(`ci.yml`)
 * - 止めたコミット: `ci.yml` に secrets を使うステップを足し、プレビュー用のワークフロー(`preview.yml`)を足す
 * 実行は、サーバーが止めたときと同じ書き方で、一時停止にする(`ci_files_changed`)。
 */

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { cloneDir } from "@/server/infrastructure/git/clone-path";

import type { ShowcaseContext } from "./context";

/** 止まったタスクのリポジトリ。「ブログ」が登録している。 */
const REPOSITORY = "acme/blog-worker";

// コミットの日時。作者と中身が決まっているので、日時も決めると、SHA が作るたびに変わらない。
const COMMIT_DATE = "2026-12-01T00:00:00Z";

const CI_BEFORE = [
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
  "      - run: bun install --frozen-lockfile",
  "      - run: bun test",
  "",
].join("\n");

const CI_AFTER = `${CI_BEFORE}${[
  "  deploy-preview:",
  "    needs: test",
  "    runs-on: ubuntu-latest",
  "    steps:",
  "      - uses: actions/checkout@v4",
  "      - name: Deploy the preview",
  "        run: ./scripts/deploy.sh",
  "        env:",
  "          DEPLOY_TOKEN: ${{ secrets.DEPLOY_TOKEN }}",
  "",
].join("\n")}`;

const PREVIEW_WORKFLOW = [
  "name: preview-cleanup",
  "on:",
  "  pull_request:",
  "    types: [closed]",
  "jobs:",
  "  cleanup:",
  "    runs-on: ubuntu-latest",
  "    steps:",
  "      - run: ./scripts/cleanup-preview.sh",
  "        env:",
  "          DEPLOY_TOKEN: ${{ secrets.DEPLOY_TOKEN }}",
  "",
].join("\n");

// 利用者の git の設定を読ませず、決まった作者と日時でコミットする。
async function git(cwd: string, args: readonly string[]): Promise<string> {
  const child = Bun.spawn(["git", ...args], {
    cwd,
    env: {
      PATH: process.env.PATH ?? "",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "showcase",
      GIT_AUTHOR_EMAIL: "showcase@example.invalid",
      GIT_COMMITTER_NAME: "showcase",
      GIT_COMMITTER_EMAIL: "showcase@example.invalid",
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

async function write(root: string, path: string, text: string): Promise<void> {
  await Bun.write(join(root, path), text);
}

/**
 * 2つのコミットを持つ bare の複製を作り、2つのコミットを返す。
 *
 * @param reposDir 複製を置くフォルダ(サーバーの `repos`)。
 * @returns `startSha` は着手のコミット、`heldSha` は止めたコミット。
 */
async function createClone(
  reposDir: string,
): Promise<{ readonly startSha: string; readonly heldSha: string }> {
  const work = await mkdtemp(join(tmpdir(), "afk-showcase-ci-"));
  try {
    await git(work, ["init", "--quiet", "--initial-branch=main"]);
    await write(work, "README.md", "# blog-worker\n");
    await write(work, ".github/workflows/ci.yml", CI_BEFORE);
    await git(work, ["add", "--all"]);
    await git(work, ["commit", "--quiet", "-m", "Initial commit"]);
    const startSha = await git(work, ["rev-parse", "HEAD"]);
    await write(work, ".github/workflows/ci.yml", CI_AFTER);
    await write(work, ".github/workflows/preview.yml", PREVIEW_WORKFLOW);
    await git(work, ["add", "--all"]);
    await git(work, ["commit", "--quiet", "-m", "Deploy a preview per PR"]);
    const heldSha = await git(work, ["rev-parse", "HEAD"]);
    const clone = cloneDir(reposDir, REPOSITORY);
    await git(work, ["clone", "--quiet", "--bare", work, clone]);
    return { startSha, heldSha };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/**
 * CI のファイルの変更で止まったタスクと、その差分を読む複製を足す。
 *
 * @param context 見本を書く道具。
 * @param reposDir 複製を置くフォルダ(サーバーの `repos`)。
 */
export async function seedCiFiles(
  context: ShowcaseContext,
  reposDir: string,
): Promise<void> {
  const { addItem, addRun, move } = context;
  const { startSha, heldSha } = await createClone(reposDir);
  addItem("ci-files", {
    title: "PR ごとに、プレビューの環境へ自動で配置する",
    kind: "chore",
    description: "配置には、既存の `scripts/deploy.sh` を使う。",
    product: "blog",
    repository: REPOSITORY,
    createdAgoMinutes: 60 * 6,
  });
  const heldAt = context.ago(60 * 5 - 14);
  addRun("ci-files", "ci-files-1", {
    repository: REPOSITORY,
    startedAgoMinutes: 60 * 5,
    result: "running",
    phase: "publishing",
    costUsd: 0.64,
    changes: { activeMs: 14 * 60 * 1000, startSha },
  });
  move("ci-files", "todo", "running", {
    reason: "start",
    agoMinutes: 60 * 5,
    runKey: "ci-files-1",
  });
  // サーバーが止めたときと同じ書き方(`pauseForCiFiles`)。解除の時刻は持たない。
  move("ci-files", "running", "paused", {
    reason: "ci_files_changed",
    agoMinutes: 60 * 5 - 14,
    runKey: "ci-files-1",
    run: {
      result: "paused",
      pauseReason: "ci_files_changed",
      pausedAt: heldAt,
      resumeAt: null,
      resumeRequestedAt: null,
      heldSha,
      heldAt,
      pushAllowedSha: null,
      pushAllowedAt: null,
      pushAllowedEntry: null,
    },
  });
}
