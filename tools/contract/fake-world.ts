// 偽の gh に、本物と比べるためのデータを置く。
// どの読み出しも、空でない答えになるようにする。空の一覧は、要素の形を比べられないためである。

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  commentsPath,
  FAKE_JOB_ID_BASE,
  FAKE_REVIEW_ID_BASE,
  issuesPath,
  labelRecord,
  labelsPath,
  MERGE_COMMIT_SHA,
  MERGE_COMMIT_SHA_CANCELLED,
  MERGE_COMMIT_SHA_FAILED,
  MERGE_COMMIT_SHA_PENDING,
  pullRequestsPath,
  repliesPath,
  repositoryOverridePath,
  VIEWER_LOGIN,
  VIEWER_USER_ID,
} from "@tools/fakes/fake-gh";
import { writeFakes } from "@tools/fakes/fakes";

import type { Picks } from "./plan";

const REPOSITORY = "acme/store-web";
const LABEL = "afk-review";
const AT = "2026-12-09T00:00:00.000Z";

const WORKFLOW = `on: [push, pull_request]
permissions:
  contents: write
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - run: echo test
`;

function put(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value)}\n`);
}

function run(argv: readonly string[], stdin = ""): string {
  const child = Bun.spawnSync([...argv], {
    stdin: new TextEncoder().encode(stdin),
  });
  if (child.exitCode !== 0) {
    throw new Error(`${argv.join(" ")} failed: ${child.stderr.toString()}`);
  }
  return child.stdout.toString().trim();
}

/**
 * 偽の GitHub を作る。
 *
 * @param folder 置き場。
 * @returns 偽の gh のパスと、読む対象。
 */
export async function createFakeWorld(
  folder: string,
): Promise<{ readonly gh: string; readonly picks: Picks }> {
  const git = Bun.which("git");
  if (git === null) throw new Error("git is not on the PATH");
  const fakes = await writeFakes(folder, git);
  const gh = join(fakes.bin, "gh");

  const bare = join(fakes.origins, `${REPOSITORY}.git`);
  mkdirSync(bare, { recursive: true });
  run([join(fakes.bin, "git"), "init", "--quiet", "--bare", bare]);
  const inBare = (...args: string[]) =>
    run([join(fakes.bin, "git"), `--git-dir=${bare}`, ...args]);
  const tree = inBare("mktree");
  const base = inBare("commit-tree", tree, "-m", "Initial commit");
  const tip = inBare("commit-tree", tree, "-p", base, "-m", "Add a feature");
  inBare("update-ref", "refs/heads/main", base);
  inBare("update-ref", "refs/heads/feature/afk-1", tip);
  run([gh, "pr", "create", "-R", REPOSITORY, "--head", "feature/afk-1"]);
  writeFileSync(join(fakes.ghState, "pr-2"), "MERGED");

  writeFileSync(labelsPath(fakes.ghState), labelRecord(REPOSITORY, LABEL));
  put(pullRequestsPath(fakes.ghState, REPOSITORY), {
    pullRequests: [
      {
        id: "PR_1",
        number: 1,
        labeledAt: AT,
        headSha: tip,
        files: ["src/a.ts"],
        checks: "failure",
      },
    ],
  });
  put(issuesPath(fakes.ghState, REPOSITORY), {
    issues: [
      {
        id: "I_1",
        number: 3,
        title: "A title",
        body: "A body.",
        labeledAt: AT,
        changes: {
          lastEditedAt: AT,
          comments: [
            { id: "IC_9", createdAt: AT, author: "viewer", body: "Mine." },
            { id: "IC_10", createdAt: AT, author: "other", body: "Theirs." },
          ],
        },
      },
    ],
  });
  put(commentsPath(fakes.ghState, 1), {
    since: AT,
    comments: [
      { kind: "issue_comment", id: "IC_1", databaseId: 11, body: "Why?" },
      {
        kind: "review_comment",
        id: "PRRC_1",
        databaseId: 12,
        body: "Rename it.",
        path: "src/a.ts",
        line: 3,
        diffHunk: "@@ -1 +1 @@",
      },
    ],
  });
  run(
    [
      gh,
      "api",
      "--method",
      "POST",
      `repos/${REPOSITORY}/pulls/1/reviews`,
      "--input",
      "-",
    ],
    JSON.stringify({
      commit_id: tip,
      body: "Looks good.",
      event: "COMMENT",
      comments: [
        { path: "src/a.ts", line: 1, side: "RIGHT", body: "Rename it." },
      ],
    }),
  );
  put(repliesPath(fakes.ghState, 1), {
    rootCreatedAt: AT,
    replies: [
      {
        id: "PRRC_reply",
        reviewId: FAKE_REVIEW_ID_BASE + 1,
        rootIndex: 0,
        authorId: VIEWER_USER_ID,
        authorLogin: VIEWER_LOGIN,
        association: "OWNER",
        body: "Done.",
        path: "src/a.ts",
        line: 1,
        createdAt: AT,
      },
    ],
  });
  put(repositoryOverridePath(fakes.ghState, REPOSITORY), {
    ci: {
      secrets: ["TOKEN"],
      environments: [
        { name: "production", secrets: ["KEY"], protectedBranches: true },
      ],
      tokenWrite: true,
      protectionRules: ["main"],
      rulesets: [{ include: ["~DEFAULT_BRANCH"] }],
      workflows: [{ path: ".github/workflows/ci.yml", content: WORKFLOW }],
    },
  });

  return {
    gh,
    picks: {
      repository: REPOSITORY,
      adminRepository: REPOSITORY,
      pullRequest: 1,
      pullRequestBranch: "feature/afk-1",
      mergedPullRequest: 2,
      issue: 3,
      // 1番の PR の、失敗したジョブ(2つ目)。
      job: FAKE_JOB_ID_BASE + 11,
      pullRequestLabel: LABEL,
      issueLabel: LABEL,
      commits: [
        MERGE_COMMIT_SHA,
        MERGE_COMMIT_SHA_FAILED,
        MERGE_COMMIT_SHA_PENDING,
        MERGE_COMMIT_SHA_CANCELLED,
      ],
      onlyServedByFake: true,
    },
  };
}
