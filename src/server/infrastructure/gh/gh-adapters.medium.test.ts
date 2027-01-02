import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import {
  createGhAdapters,
  type GhLimits,
} from "@/server/infrastructure/gh/gh-adapters";
import { createProcessRegistry } from "@/server/infrastructure/process/process-registry";

// GitHub につながらない gh と git を、本物のプロセスで動かし、失敗が1件ずつ数えられることを確かめる。
// 本物の gh とネットワークには出ない。

const TIMEOUT_MS = 10_000;
const MAX_STDOUT_BYTES = 1024 * 1024;
const PAGES = {
  timeoutMs: TIMEOUT_MS,
  pageCap: 2,
  maxStdoutBytes: MAX_STDOUT_BYTES,
};

const LIMITS: GhLimits = {
  timeoutMs: TIMEOUT_MS,
  loginTimeoutMs: TIMEOUT_MS,
  publishTimeoutMs: TIMEOUT_MS,
  create: PAGES,
  list: PAGES,
  comments: PAGES,
  issues: PAGES,
  reader: PAGES,
  replies: PAGES,
  reviews: PAGES,
};

const REPO = "acme/blog";
const SHA = "a".repeat(40);

let folder: string;
let originalPath: string | undefined;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "gh-adapters-"));
  placeFakeCommand(
    join(folder, "gh"),
    "echo 'error connecting to api.github.com' >&2; exit 1",
  );
  placeFakeCommand(
    join(folder, "git"),
    "echo 'fatal: Could not resolve host: github.com' >&2; exit 128",
  );
  // 環境を受け取らない ports は、サーバーの PATH から gh を探す。
  originalPath = process.env["PATH"];
  process.env["PATH"] = [folder, originalPath].join(delimiter);
});

afterEach(() => {
  process.env["PATH"] = originalPath;
  rmSync(folder, { recursive: true, force: true });
});

function setUp() {
  const failures: string[] = [];
  const adapters = createGhAdapters(LIMITS, {
    env: { PATH: process.env["PATH"] },
    reposDir: join(folder, "repos"),
    registry: createProcessRegistry(),
    log: () => {},
    onFailure: (kind) => failures.push(kind),
  });
  return { adapters, failures };
}

type Adapters = ReturnType<typeof createGhAdapters>;

// port ごとの、メソッドの呼び方。メソッドを足すと、ここに足すまで型の検査が落ちる。
const CALLS: {
  readonly [Port in keyof Adapters]: {
    readonly [Method in keyof Adapters[Port]]: (
      port: Adapters[Port],
    ) => unknown;
  };
} = {
  repositories: {
    listViewerRepositories: (port) => port.listViewerRepositories(),
    findById: (port) => port.findById("R_1"),
    findByName: (port) => port.findByName(REPO),
  },
  pullRequests: {
    push: (port) => port.push({ fullName: REPO, branch: "feat/a", sha: SHA }),
    create: (port) =>
      port.create({
        fullName: REPO,
        head: "feat/a",
        sha: SHA,
        base: "main",
        title: "Add search",
        body: "Body",
      }),
    findOpen: (port) => port.findOpen(REPO, "feat/a", SHA),
    rewriteBody: (port) =>
      port.rewriteBody({ fullName: REPO, number: 1, rewrite: (body) => body }),
    addLabel: (port) =>
      port.addLabel({ fullName: REPO, number: 1, label: "afk" }),
    commentWithFiles: (port) =>
      port.commentWithFiles({
        fullName: REPO,
        number: 1,
        body: "Body",
        marker: "marker",
        files: [],
      }),
    close: (port) => port.close({ fullName: REPO, number: 1 }),
    state: (port) => port.state(REPO, 1),
    states: (port) => port.states(REPO, [1]),
  },
  login: { check: (port) => port.check() },
  ciExposure: { read: (port) => port.read(REPO) },
  reviewPullRequests: {
    readLabeledPullRequests: (port) =>
      port.readLabeledPullRequests(REPO, "afk"),
    readPullRequestStates: (port) => port.readPullRequestStates(["PR_1"]),
    readPullRequest: (port) => port.readPullRequest("PR_1"),
    readHeadChecks: (port) => port.readHeadChecks("PR_1"),
    readJobLog: (port) => port.readJobLog(REPO, 1),
  },
  reviewPullRequestsForRequest: {
    readLabeledPullRequests: (port) =>
      port.readLabeledPullRequests(REPO, "afk"),
    readPullRequestStates: (port) => port.readPullRequestStates(["PR_1"]),
    readPullRequest: (port) => port.readPullRequest("PR_1"),
    readHeadChecks: (port) => port.readHeadChecks("PR_1"),
    readJobLog: (port) => port.readJobLog(REPO, 1),
  },
  ciJobs: {
    readHeadChecks: (port) => port.readHeadChecks(REPO, 1),
    rerunFailedJobs: (port) => port.rerunFailedJobs(REPO, 1),
  },
  comments: {
    readPullRequest: (port) => port.readPullRequest(REPO, 1),
    readPullRequestHead: (port) => port.readPullRequestHead(REPO, 1),
    readContents: (port) =>
      port.readContents([{ kind: "issue_comment", id: "IC_1" }]),
  },
  reviewReplies: {
    readReplies: (port) => port.readReplies(REPO, 1),
    readRole: (port) => port.readRole(REPO, "octocat"),
  },
  reactions: { addEyes: (port) => port.addEyes({ subjectId: "IC_1" }) },
  replies: {
    replyToThread: (port) =>
      port.replyToThread({ threadId: "PRRT_1", body: "Done" }),
    resolveThread: (port) => port.resolveThread({ threadId: "PRRT_1" }),
    hideReview: (port) => port.hideReview({ reviewId: "PRR_1" }),
    commentOnPullRequest: (port) =>
      port.commentOnPullRequest({ pullRequestId: "PR_1", body: "Done" }),
  },
  issues: {
    readLabeledIssues: (port) => port.readLabeledIssues(REPO, "afk"),
    createLabel: (port) => port.createLabel(REPO, "afk"),
    readIssueStates: (port) => port.readIssueStates(["I_1"]),
    readIssueChanges: (port) =>
      port.readIssueChanges([{ id: "I_1", since: new Date(0) }]),
    commentOnIssue: (port) =>
      port.commentOnIssue({ issueId: "I_1", body: "Done" }),
    closeIssue: (port) => port.closeIssue("I_1"),
  },
  mergeChecks: {
    readMergeCheckStates: (port) => port.readMergeCheckStates(REPO, [SHA]),
    readDefaultBranchHead: (port) => port.readDefaultBranchHead(REPO, SHA),
    readDefaultBranchCi: (port) => port.readDefaultBranchCi(REPO),
  },
  reviews: {
    readViewerLogin: (port) => port.readViewerLogin(),
    readViewerReviews: (port) => port.readViewerReviews("PR_1", "octocat"),
    readDiff: (port) => port.readDiff(REPO, 1),
    readDiffAt: (port) => port.readDiffAt(REPO, "main", SHA),
    createReview: (port) =>
      port.createReview({
        repository: REPO,
        number: 1,
        commitId: SHA,
        body: "Body",
        draft: false,
        comments: [],
      }),
    readReviewComments: (port) => port.readReviewComments(REPO, 1, 1),
    setStatus: (port) =>
      port.setStatus({
        repository: REPO,
        sha: SHA,
        context: "afk/review",
        state: "success",
        description: "Reviewed",
      }),
  },
  repositoryCreator: {
    createPrivate: (port) => port.createPrivate("acme/extension"),
  },
  reader: {
    listPullRequests: (port) =>
      port.listPullRequests(REPO, { state: "open", limit: 1 }),
    readPullRequest: (port) => port.readPullRequest(REPO, 1),
    readPullRequestContent: (port) => port.readPullRequestContent(REPO, 1),
    readPullRequestAuthor: (port) => port.readPullRequestAuthor(REPO, 1),
    readPullRequestDiff: (port) => port.readPullRequestDiff(REPO, 1),
    listIssues: (port) => port.listIssues(REPO, { state: "open", limit: 1 }),
    readIssue: (port) => port.readIssue(REPO, 1),
  },
};

describe("createGhAdapters without a network", () => {
  // PR の作成は、つながらないと、間を空けて試し直す。待たないように、下で別に確かめる。
  const methods = Object.entries(CALLS)
    .flatMap(([port, calls]) =>
      Object.keys(calls).map((method) => [port, method] as const),
    )
    .filter(([, method]) => method !== "create");

  test.each(methods)(
    "counts one failure for one call of %s.%s",
    async (port, method) => {
      const { adapters, failures } = setUp();
      const call: unknown = Reflect.get(Reflect.get(CALLS, port), method);
      if (typeof call !== "function") throw new Error("not a method");

      await Reflect.apply(call, undefined, [Reflect.get(adapters, port)]);

      expect(failures).toEqual(["gh_network"]);
    },
  );

  // 書く操作と、ログインの確かめと、リポジトリの作成。答えは失敗の種類を持たないので、実装が知らせる。
  const WRITES = [
    ["login", "check"],
    ["reactions", "addEyes"],
    ["replies", "replyToThread"],
    ["replies", "resolveThread"],
    ["replies", "hideReview"],
    ["replies", "commentOnPullRequest"],
    ["issues", "commentOnIssue"],
    ["issues", "closeIssue"],
    ["reviews", "createReview"],
    ["reviews", "setStatus"],
    ["repositoryCreator", "createPrivate"],
  ] as const;

  async function failuresOf(port: string, method: string, body: string) {
    placeFakeCommand(join(folder, "gh"), body);
    const { adapters, failures } = setUp();
    const call: unknown = Reflect.get(Reflect.get(CALLS, port), method);
    if (typeof call !== "function") throw new Error("not a method");
    await Reflect.apply(call, undefined, [Reflect.get(adapters, port)]);
    return failures;
  }

  test.each(WRITES)(
    "counts a login that is needed once for %s.%s",
    async (port, method) => {
      expect(await failuresOf(port, method, "exit 4")).toEqual([
        "gh_unauthenticated",
      ]);
    },
  );

  // 答えに失敗の文が残るので、包む側が文から数える書く操作。
  const PULL_REQUEST_WRITES = [
    ["pullRequests", "create"],
    ["pullRequests", "rewriteBody"],
    ["pullRequests", "addLabel"],
    ["pullRequests", "commentWithFiles"],
    ["pullRequests", "close"],
  ] as const;

  test.each([
    ...WRITES.filter(([port]) => port !== "login"),
    ...PULL_REQUEST_WRITES,
  ])("does not count what GitHub refused for %s.%s", async (port, method) => {
    expect(
      await failuresOf(
        port,
        method,
        "echo 'gh: Forbidden (HTTP 403)' >&2; exit 1",
      ),
    ).toEqual([]);
  });

  // 形の違う宛先は、gh を動かさずに断る。
  test("counts one failure for each write whose destination has a wrong shape", async () => {
    const { adapters, failures } = setUp();

    await adapters.reactions.addEyes({ subjectId: "a b" });
    await adapters.replies.replyToThread({ threadId: "a b", body: "Done" });
    await adapters.replies.resolveThread({ threadId: "a b" });
    await adapters.replies.hideReview({ reviewId: "a b" });
    await adapters.issues.closeIssue("a b");
    await adapters.reviews.setStatus({
      repository: "acme",
      sha: SHA,
      context: "afk/review",
      state: "success",
      description: "Reviewed",
    });

    expect(failures).toEqual(Array.from({ length: 6 }, () => "gh_unexpected"));
  });

  test("counts one failure for one pull request that was not created", async () => {
    placeFakeCommand(
      join(folder, "gh"),
      "echo 'HTTP 401: Bad credentials' >&2; exit 1",
    );
    const { adapters, failures } = setUp();

    await CALLS.pullRequests.create(adapters.pullRequests);

    expect(failures).toEqual(["gh_unauthenticated"]);
  });
});
