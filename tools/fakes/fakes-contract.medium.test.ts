import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { failedStepLog } from "@/server/domain/ci-job-log";
import { createClaudeLogin } from "@/server/infrastructure/agent/claude-login";
import { createGhCiExposure } from "@/server/infrastructure/gh/gh-ci-exposure";
import { createGhComments } from "@/server/infrastructure/gh/gh-comments";
import { createGhLogin } from "@/server/infrastructure/gh/gh-login";
import { createGhMergeChecks } from "@/server/infrastructure/gh/gh-merge-checks";
import { createGhPullRequestStates } from "@/server/infrastructure/gh/gh-pull-request-states";
import { statusOf } from "@/server/infrastructure/gh/gh-pull-request-status";
import { createGhPullRequests } from "@/server/infrastructure/gh/gh-pull-requests";
import { createGhReviewPullRequests } from "@/server/infrastructure/gh/gh-review-pull-requests";
import { createGhReviewReplies } from "@/server/infrastructure/gh/gh-review-replies";
import { createGhReviews } from "@/server/infrastructure/gh/gh-reviews";

import {
  commentsPath,
  FAKE_JOB_ID_BASE,
  MERGE_COMMIT_SHA,
  MERGE_COMMIT_SHA_CANCELLED,
  MERGE_COMMIT_SHA_FAILED,
  MERGE_COMMIT_SHA_PENDING,
  pullRequestsPath,
  repliesPath,
  repositoryOverridePath,
  VIEWER_LOGIN,
} from "./fake-gh";
import { type Fakes, writeFakes } from "./fakes";

// 偽の gh が、本物のアダプターの問い合わせを受けて、そのアダプターが読める答えを返すことを確かめる。
// 本物のアダプターを偽の gh に向けて動かす。答えの形がずれると、アダプターが読めないものとして断るので、ここで落ちる。
// 偽の claude の引数と出力の行は、`fake-claude-args.small.test.ts` と `fake-claude-stream.small.test.ts` が確かめる。

let root: string;
let fakes: Fakes;

const REPOSITORY = "acme/store-web";
const HEAD = "a".repeat(40);

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "fakes-contract-"));
  const git = Bun.which("git");
  if (git === null) throw new Error("git is not on the PATH");
  fakes = await writeFakes(join(root, "fakes"), git);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const gh = () => join(fakes.bin, "gh");

// 偽の gh がリポジトリとして答えるよう、origin の置き場に、空の bare リポジトリを作る。
function addRepository(fullName = REPOSITORY): string {
  const bare = join(fakes.origins, `${fullName}.git`);
  mkdirSync(bare, { recursive: true });
  const init = Bun.spawnSync([
    join(fakes.bin, "git"),
    "init",
    "--quiet",
    "--bare",
    bare,
  ]);
  expect(init.exitCode).toBe(0);
  return bare;
}

// ラベルを付けた PR を、置き場に書く。
function placePullRequests(
  pullRequests: readonly Record<string, unknown>[],
  fullName = REPOSITORY,
): void {
  const path = pullRequestsPath(fakes.ghState, fullName);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, JSON.stringify({ pullRequests }));
}

const LABELED_AT = "2026-12-02T09:00:00.000Z";

const PLACED = {
  id: "PR_store_web_71",
  number: 71,
  labeledAt: LABELED_AT,
  headSha: HEAD,
  files: ["src/a.ts"],
} as const;

// 偽の gh の `pr-<番号>` に、PR の状態の語を書く。
function savePullRequestState(number: number, word: string): void {
  writeFileSync(join(fakes.ghState, `pr-${number}`), word);
}

describe("the real login check read from the fake claude", () => {
  test("takes the fake claude as logged in, with the day that the login ends", async () => {
    const login = createClaudeLogin({
      command: join(fakes.bin, "claude"),
      loginDir: join(root, "claude-login"),
      env: process.env,
      clock: { now: () => new Date() },
    });

    expect(await login.login()).toMatchObject({
      loggedIn: true,
      expiresAt: expect.any(Date),
    });
  });
});

describe("the real login check read from the fake gh", () => {
  test("takes the fake gh as logged in", async () => {
    const login = createGhLogin({
      command: gh(),
      env: process.env,
      timeoutMs: 20_000,
    });

    expect(await login.check()).toBe(true);
  });
});

describe("the real reader of the checks of the merge commits read from the fake gh", () => {
  const checks = () =>
    createGhMergeChecks({
      command: gh(),
      timeoutMs: 20_000,
      maxStdoutBytes: 1_000_000,
    });

  test.each([
    ["passed", MERGE_COMMIT_SHA, "success"],
    ["failed", MERGE_COMMIT_SHA_FAILED, "failure"],
    ["not finished", MERGE_COMMIT_SHA_PENDING, "pending"],
    ["was cancelled", MERGE_COMMIT_SHA_CANCELLED, "cancelled"],
  ] as const)(
    "reads the checks of a commit that %s",
    async (_case, sha, state) => {
      const answer = await checks().readMergeCheckStates(REPOSITORY, [sha]);

      expect(answer.ok && [...answer.value]).toEqual([[sha, state]]);
    },
  );

  test("leaves out a commit that the fake gh does not know", async () => {
    const answer = await checks().readMergeCheckStates(REPOSITORY, [
      "f".repeat(40),
    ]);

    expect(answer.ok && [...answer.value]).toEqual([]);
  });

  test("reads the head of the default branch as one that contains a merge commit", async () => {
    const answer = await checks().readDefaultBranchHead(
      REPOSITORY,
      MERGE_COMMIT_SHA_CANCELLED,
    );

    expect(answer).toEqual({
      ok: true,
      value: { state: "success", containsCommit: true },
    });
  });

  test("reads the head of the default branch as one that does not contain a commit that the fake gh does not know", async () => {
    const answer = await checks().readDefaultBranchHead(
      REPOSITORY,
      "f".repeat(40),
    );

    expect(answer.ok && answer.value?.containsCommit).toBe(false);
  });

  test("reads the CI of the default branch as passed", async () => {
    const answer = await checks().readDefaultBranchCi(REPOSITORY);

    expect(answer.ok && answer.value?.failedSteps).toEqual([]);
  });
});

describe("the real reader of the states of the pull requests read from the fake gh", () => {
  const states = () =>
    createGhPullRequestStates({
      command: gh(),
      env: process.env,
      timeoutMs: 20_000,
    });

  test("reads an open pull request as open", async () => {
    const read = await states()(REPOSITORY, [7]);

    expect(read.states.get(7)).toMatchObject({
      state: "open",
      mergeable: "mergeable",
      baseRefName: "main",
    });
  });

  test("reads a conflicting pull request as conflicting", async () => {
    savePullRequestState(7, "CONFLICTING");

    const read = await states()(REPOSITORY, [7]);

    expect(read.states.get(7)).toMatchObject({
      state: "open",
      mergeable: "conflicting",
    });
  });

  test("reads a merged pull request with its merge commit", async () => {
    savePullRequestState(7, "MERGED");

    const read = await states()(REPOSITORY, [7]);

    expect(read.states.get(7)).toEqual({
      state: "merged",
      mergeCommitSha: MERGE_COMMIT_SHA,
    });
  });

  test("reads a closed pull request as closed", async () => {
    savePullRequestState(7, "CLOSED");

    const read = await states()(REPOSITORY, [7]);

    expect(read.states.get(7)).toEqual({ state: "closed" });
  });

  test("reads the states of several pull requests in one query", async () => {
    savePullRequestState(8, "CLOSED");

    const read = await states()(REPOSITORY, [7, 8]);

    expect([...read.states.keys()]).toEqual([7, 8]);
  });
});

describe("the real parser of the status of a pull request read from the output of the fake gh", () => {
  async function viewed(): Promise<unknown> {
    const child = Bun.spawn(
      [
        gh(),
        "pr",
        "view",
        "7",
        "-R",
        REPOSITORY,
        "--json",
        "state,mergeable,baseRefName,headRefOid,reviewDecision,autoMergeRequest,mergeCommit",
      ],
      { stdout: "pipe", stderr: "inherit" },
    );
    return JSON.parse(await new Response(child.stdout).text());
  }

  test("reads the output for an open pull request", async () => {
    expect(statusOf(await viewed())).toMatchObject({ state: "open" });
  });

  test("reads the output for a merged pull request", async () => {
    savePullRequestState(7, "MERGED");

    expect(statusOf(await viewed())).toEqual({
      state: "merged",
      mergeCommitSha: MERGE_COMMIT_SHA,
    });
  });
});

describe("the real host of the pull requests written to by the fake gh", () => {
  const host = () =>
    createGhPullRequests({
      command: gh(),
      env: process.env,
      timeoutMs: 20_000,
      reposDir: join(root, "repos"),
    });

  // 作る PR のブランチを持つ origin。偽の gh は、ブランチの先に PR の参照を書く。
  function addBranch(): string {
    const bare = addRepository();
    const git = (args: readonly string[]) => {
      const child = Bun.spawnSync([
        join(fakes.bin, "git"),
        `--git-dir=${bare}`,
        ...args,
      ]);
      expect(child.exitCode).toBe(0);
      return child.stdout.toString().trim();
    };
    const tree = git(["mktree"]);
    const tip = git(["commit-tree", tree, "-m", "Initial commit"]);
    git(["update-ref", "refs/heads/feature/afk-1", tip]);
    return tip;
  }

  const input = (sha: string) => ({
    fullName: REPOSITORY,
    head: "feature/afk-1",
    base: "main",
    title: "Add a feature",
    body: "The body.",
    sha,
  });

  test("reads the URL that the fake gh prints as the pull request that was created", async () => {
    const sha = addBranch();

    const created = await host().create(input(sha));

    expect(created).toEqual({
      ok: true,
      number: 1,
      url: `https://github.com/${REPOSITORY}/pull/1`,
      reused: false,
    });
  });

  test("reads the pull request that was created as open", async () => {
    const sha = addBranch();
    await host().create(input(sha));

    expect(await host().state(REPOSITORY, 1)).toMatchObject({ state: "open" });
  });

  test("closes a pull request so that the next read says closed", async () => {
    const sha = addBranch();
    await host().create(input(sha));

    const closed = await host().close({ fullName: REPOSITORY, number: 1 });

    expect([closed.ok, await host().state(REPOSITORY, 1)]).toEqual([
      true,
      { state: "closed" },
    ]);
  });

  test("reads the states of the pull requests through its own reader", async () => {
    savePullRequestState(1, "MERGED");

    const read = await host().states(REPOSITORY, [1]);

    expect(read.states.get(1)).toMatchObject({ state: "merged" });
  });
});

describe("the real reader of the comments read from the fake gh", () => {
  const comments = () =>
    createGhComments({
      command: gh(),
      timeoutMs: 20_000,
      pageCap: 2,
      maxStdoutBytes: 1_000_000,
      log: () => undefined,
    });

  // `pr create` が、ブランチの先頭と PR の番号を覚えた PR 1つと、そのコメント。
  async function addPullRequestWithComments(): Promise<string> {
    const bare = addRepository();
    const git = (args: readonly string[]) => {
      const child = Bun.spawnSync([
        join(fakes.bin, "git"),
        `--git-dir=${bare}`,
        ...args,
      ]);
      expect(child.exitCode).toBe(0);
      return child.stdout.toString().trim();
    };
    const tip = git(["commit-tree", git(["mktree"]), "-m", "Initial commit"]);
    git(["update-ref", "refs/heads/feature/afk-1", tip]);
    const created = Bun.spawnSync([
      gh(),
      "pr",
      "create",
      "-R",
      REPOSITORY,
      "--head",
      "feature/afk-1",
    ]);
    expect(created.exitCode).toBe(0);
    writeFileSync(
      commentsPath(fakes.ghState, 1),
      JSON.stringify({
        since: "2026-12-09T00:00:00.000Z",
        comments: [
          {
            kind: "issue_comment",
            id: "IC_1",
            databaseId: 11,
            body: "Why?",
          },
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
      }),
    );
    return tip;
  }

  test("reads the head of the pull request", async () => {
    const tip = await addPullRequestWithComments();

    const answer = await comments().readPullRequestHead(REPOSITORY, 1);

    expect(answer).toEqual({
      ok: true,
      value: { id: "PR_1", state: "OPEN", headSha: tip },
    });
  });

  test("reads the marks of the comments of the pull request", async () => {
    await addPullRequestWithComments();

    const answer = await comments().readPullRequest(REPOSITORY, 1);

    expect(
      answer.ok && answer.value?.comments.map((comment) => comment.id),
    ).toEqual(["IC_1", "PRRC_1"]);
  });

  test("reads the text of the comments that it chose to receive", async () => {
    await addPullRequestWithComments();

    const answer = await comments().readContents([
      { kind: "review_comment", id: "PRRC_1" },
    ]);

    expect(
      answer.ok && answer.value.contents.map((content) => content.body),
    ).toEqual(["Rename it."]);
  });
});

describe("the real reader of the labeled pull requests read from the fake gh", () => {
  const reader = () =>
    createGhReviewPullRequests({
      command: gh(),
      timeoutMs: 20_000,
      pageCap: 2,
      maxStdoutBytes: 1_000_000,
      log: () => undefined,
    });

  test("reads the pull request as one that the viewer labeled", async () => {
    addRepository();
    placePullRequests([PLACED]);

    const answer = await reader().readLabeledPullRequests(
      REPOSITORY,
      "afk-review",
    );

    expect(
      answer.ok && answer.value?.pullRequests.map((pr) => pr.number),
    ).toEqual([71]);
  });

  test("reads the states of the pull requests by their IDs", async () => {
    addRepository();
    placePullRequests([{ ...PLACED, state: "MERGED" }]);

    const answer = await reader().readPullRequestStates([PLACED.id, "PR_none"]);

    expect(answer.ok && [...answer.value]).toEqual([[PLACED.id, "merged"]]);
  });

  test("reads one pull request as it is now", async () => {
    addRepository();
    placePullRequests([PLACED]);

    const answer = await reader().readPullRequest(PLACED.id);

    expect(answer.ok && answer.value?.headSha).toBe(HEAD);
  });

  test("reads the head commit of a pull request without checks as having none", async () => {
    addRepository();
    placePullRequests([PLACED]);

    const answer = await reader().readHeadChecks(PLACED.id);

    expect(answer.ok && answer.value).toEqual({
      state: "open",
      headSha: HEAD,
      checks: [],
      omitted: 0,
      rollupPending: false,
    });
  });

  test("reads the checks that are still running as pending", async () => {
    addRepository();
    placePullRequests([{ ...PLACED, checks: "pending" }]);

    const answer = await reader().readHeadChecks(PLACED.id);

    expect(answer.ok && answer.value).toEqual({
      state: "open",
      headSha: HEAD,
      checks: [
        {
          name: "check",
          outcome: "success",
          job: {
            id: FAKE_JOB_ID_BASE + 710,
            runId: 71,
            startedAt: expect.any(Date),
            completedAt: expect.any(Date),
          },
        },
        {
          name: "e2e",
          outcome: "in_progress",
          job: {
            id: FAKE_JOB_ID_BASE + 711,
            runId: 71,
            startedAt: expect.any(Date),
            completedAt: null,
          },
        },
      ],
      omitted: 0,
      rollupPending: true,
    });
  });

  test("reads the checks that all passed", async () => {
    addRepository();
    placePullRequests([{ ...PLACED, checks: "success" }]);

    const answer = await reader().readHeadChecks(PLACED.id);

    expect(
      answer.ok && answer.value?.checks.map((check) => check.outcome),
    ).toEqual(["success", "success"]);
  });

  test("reads a failed check as failed", async () => {
    addRepository();
    placePullRequests([{ ...PLACED, checks: "failure" }]);

    const answer = await reader().readHeadChecks(PLACED.id);

    expect(
      answer.ok && answer.value?.checks.map((check) => check.outcome),
    ).toEqual(["success", "failure"]);
  });

  test("reads the steps and the log of a failed job", async () => {
    addRepository();
    placePullRequests([{ ...PLACED, checks: "failure" }]);

    const answer = await reader().readJobLog(
      REPOSITORY,
      FAKE_JOB_ID_BASE + 711,
    );

    expect(
      answer.ok &&
        answer.value !== null &&
        failedStepLog(answer.value.text, answer.value.steps),
    ).toEqual({
      steps: ["Run bun run e2e"],
      lines: [
        "##[group]Run bun run e2e",
        "##[endgroup]",
        "error: expect(received).toBe(expected)",
        "(fail) opens the list",
        "##[error]Process completed with exit code 1.",
      ],
      clipped: false,
    });
  });

  test("is refused the log with its colors when it does not allow the escape sequences", () => {
    addRepository();
    placePullRequests([{ ...PLACED, checks: "failure" }]);

    const { exitCode, stdout, stderr } = Bun.spawnSync([
      gh(),
      "api",
      "--method",
      "GET",
      `repos/${REPOSITORY}/actions/jobs/${FAKE_JOB_ID_BASE + 711}/logs`,
    ]);

    expect([exitCode, stdout.toString(), stderr.toString()]).toEqual([
      1,
      "",
      "the response contains terminal escape sequences; pass --allow-escape-sequences to output it anyway\n",
    ]);
  });

  test("reads no log for a job that is still running", async () => {
    addRepository();
    placePullRequests([{ ...PLACED, checks: "pending" }]);

    expect(
      await reader().readJobLog(REPOSITORY, FAKE_JOB_ID_BASE + 711),
    ).toEqual({ ok: true, value: null });
  });

  test("reads an unknown pull request as null", async () => {
    addRepository();
    placePullRequests([PLACED]);

    expect(await reader().readHeadChecks("PR_none")).toEqual({
      ok: true,
      value: null,
    });
  });
});

describe("the real reader of the replies read from the fake gh", () => {
  const replies = () =>
    createGhReviewReplies({
      command: gh(),
      timeoutMs: 20_000,
      pageCap: 2,
      maxStdoutBytes: 1_000_000,
      log: () => undefined,
    });

  test("reads the pull request that has no reply as one without a reply", async () => {
    addRepository();
    placePullRequests([PLACED]);

    const answer = await replies().readReplies(REPOSITORY, 71);

    expect(answer.ok && answer.value?.replies).toEqual([]);
  });

  test("reads a reply that is saved for the pull request", async () => {
    addRepository();
    placePullRequests([PLACED]);
    writeFileSync(
      join(fakes.ghState, "reviews.jsonl"),
      `${JSON.stringify({
        id: 9001,
        repository: REPOSITORY,
        number: 71,
        draft: false,
        body: "A review.",
        comments: [{ path: "src/a.ts", body: "Rename it." }],
      })}\n`,
    );
    writeFileSync(
      repliesPath(fakes.ghState, 71),
      JSON.stringify({
        rootCreatedAt: "2026-12-01T00:00:00.000Z",
        replies: [
          {
            id: "PRRC_reply_1",
            reviewId: 9001,
            rootIndex: 0,
            authorId: "U_human",
            authorLogin: "reviewer",
            association: "COLLABORATOR",
            body: "Done?",
            path: "src/a.ts",
            line: 1,
            createdAt: "2026-12-02T00:00:00.000Z",
          },
        ],
      }),
    );

    const answer = await replies().readReplies(REPOSITORY, 71);

    expect(answer.ok && answer.value?.replies.map((reply) => reply.id)).toEqual(
      ["PRRC_reply_1"],
    );
  });

  test("reads the role of a collaborator as one that can write", async () => {
    const answer = await replies().readRole(REPOSITORY, "reviewer");

    expect(answer).toEqual({ ok: true, value: "write" });
  });
});

describe("the real reviews read from and written to the fake gh", () => {
  const reviews = () =>
    createGhReviews({
      command: gh(),
      timeoutMs: 20_000,
      pageCap: 2,
      maxStdoutBytes: 1_000_000,
      log: () => undefined,
    });

  test("reads the login of the viewer", async () => {
    expect(await reviews().readViewerLogin()).toEqual({
      ok: true,
      value: VIEWER_LOGIN,
    });
  });

  test("reads the reviews of the viewer as none before one is written", async () => {
    addRepository();
    placePullRequests([PLACED]);

    const answer = await reviews().readViewerReviews(PLACED.id, VIEWER_LOGIN);

    expect(answer).toEqual({
      ok: true,
      value: { reviews: [], complete: true },
    });
  });

  test("reads the diff of the pull request as the lines that were added", async () => {
    addRepository();
    placePullRequests([PLACED]);

    const answer = await reviews().readDiff(REPOSITORY, 71);

    expect(answer.ok && answer.value?.has("src/a.ts")).toBe(true);
  });

  test("reads the diff of the commit that is the head of the pull request, against a branch with a slash and a hash in its name", async () => {
    addRepository();
    placePullRequests([PLACED]);

    const answer = await reviews().readDiffAt(REPOSITORY, "release/a#b", HEAD);

    expect(answer.ok && answer.value?.has("src/a.ts")).toBe(true);
  });

  test("answers null for a commit that the pull request does not have", async () => {
    addRepository();
    placePullRequests([PLACED]);

    const answer = await reviews().readDiffAt(
      REPOSITORY,
      "main",
      "d".repeat(40),
    );

    expect(answer).toEqual({ ok: true, value: null });
  });

  test("writes a review and reads it back as a review of the viewer", async () => {
    addRepository();
    placePullRequests([PLACED]);
    await reviews().createReview({
      repository: REPOSITORY,
      number: 71,
      commitId: HEAD,
      body: "A review.",
      draft: false,
      comments: [{ path: "src/a.ts", line: 3, body: "Rename it." }],
    });

    const answer = await reviews().readViewerReviews(PLACED.id, VIEWER_LOGIN);

    expect(
      answer.ok && answer.value?.reviews.map((review) => review.state),
    ).toEqual(["COMMENTED"]);
  });

  test("reads the line comments of the review that it wrote", async () => {
    addRepository();
    placePullRequests([PLACED]);
    const created = await reviews().createReview({
      repository: REPOSITORY,
      number: 71,
      commitId: HEAD,
      body: "A review.",
      draft: true,
      comments: [{ path: "src/a.ts", line: 3, body: "Rename it." }],
    });

    const answer = await reviews().readReviewComments(
      REPOSITORY,
      71,
      created.ok ? created.value.databaseId : 0,
    );

    expect(answer.ok && answer.value?.map((comment) => comment.path)).toEqual([
      "src/a.ts",
    ]);
  });

  test("sets a status on a commit", async () => {
    const answer = await reviews().setStatus({
      repository: REPOSITORY,
      sha: HEAD,
      context: "afk-factory",
      state: "success",
      description: "Reviewed.",
    });

    expect(answer.ok).toBe(true);
  });
});

describe("the real reader of the workflows read from the fake gh", () => {
  const source = () => createGhCiExposure({ command: gh(), timeoutMs: 20_000 });

  function addWorkflow(path: string, content: string): void {
    addRepository();
    const override = repositoryOverridePath(fakes.ghState, REPOSITORY);
    mkdirSync(join(override, ".."), { recursive: true });
    writeFileSync(
      override,
      JSON.stringify({ ci: { workflows: [{ path, content }] } }),
    );
  }

  async function workflowsRead() {
    const answer = await source().read(REPOSITORY);
    if (!answer.ok || !("workflows" in answer.value)) {
      throw new Error("The fake gh did not answer the CI settings");
    }
    return answer.value.workflows;
  }

  test("reads the workflow that the folder holds, through the contents of its blob", async () => {
    addWorkflow(".github/workflows/preview.yml", "on: pull_request_target\n");

    expect(await workflowsRead()).toEqual([
      {
        path: ".github/workflows/preview.yml",
        triggers: ["pull_request_target"],
        writePermissions: [],
      },
    ]);
  });
});
