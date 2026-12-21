import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import { createGhCiExposure } from "@/server/infrastructure/gh/gh-ci-exposure";
import { createGhComments } from "@/server/infrastructure/gh/gh-comments";
import { createGhIssues } from "@/server/infrastructure/gh/gh-issues";
import { createGhMergeChecks } from "@/server/infrastructure/gh/gh-merge-checks";
import { createGhReader } from "@/server/infrastructure/gh/gh-reader";
import {
  createGhReactions,
  createGhReplies,
} from "@/server/infrastructure/gh/gh-replies";
import { createGhRepositories } from "@/server/infrastructure/gh/gh-repositories";
import { createGhRepositoryCreator } from "@/server/infrastructure/gh/gh-repository-creator";
import { createGhReviewPullRequests } from "@/server/infrastructure/gh/gh-review-pull-requests";
import { createGhReviewReplies } from "@/server/infrastructure/gh/gh-review-replies";
import { createGhReviews } from "@/server/infrastructure/gh/gh-reviews";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";

// 更新の前の確かめ(`inFlight`)は、登録した子のプロセスを数える。
// どの gh の ports も、動かす gh を登録することを、1つずつ確かめる。登録を忘れた ports は、更新の前の確かめに、動いていないように見える。
// 答えの中身は見ない。偽の gh は、何を聞かれても、空の JSON を返す。

const TIMEOUT_MS = 5000;
const MAX_STDOUT_BYTES = 1_000_000;
const NODE = "MDEyOklzc3VlQ29tbWVudDE=";

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "gh-registry-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

function fakeGh(): string {
  const path = join(folder, "gh");
  placeFakeCommand(path, "echo '{}'");
  return path;
}

// 登録された回数を数える登録先。止めることはしない。
function countingRegistry() {
  const tracked = { count: 0 };
  const registry: ProcessRegistry = {
    track: () => {
      tracked.count += 1;
      return () => {};
    },
    trackWait: () => () => {},
    activeCount: () => 0,
    stopAll: () => {},
  };
  return { registry, tracked };
}

type Call = (setup: {
  readonly command: string;
  readonly registry: ProcessRegistry;
}) => Promise<unknown>;

const CALLS: readonly (readonly [string, Call])[] = [
  [
    "repositories",
    ({ command, registry }) =>
      createGhRepositories({
        command,
        registry,
        timeoutMs: TIMEOUT_MS,
        listTimeoutMs: TIMEOUT_MS,
        listPageCap: 1,
      }).findByName("acme/web"),
  ],
  [
    "ciExposure",
    ({ command, registry }) =>
      createGhCiExposure({ command, registry, timeoutMs: TIMEOUT_MS }).read(
        "acme/web",
      ),
  ],
  [
    "reviewPullRequests",
    ({ command, registry }) =>
      createGhReviewPullRequests({
        command,
        registry,
        timeoutMs: TIMEOUT_MS,
        pageCap: 1,
        maxStdoutBytes: MAX_STDOUT_BYTES,
        log: () => {},
      }).readLabeledPullRequests("acme/web", "afk"),
  ],
  [
    "comments",
    ({ command, registry }) =>
      createGhComments({
        command,
        registry,
        timeoutMs: TIMEOUT_MS,
        pageCap: 1,
        maxStdoutBytes: MAX_STDOUT_BYTES,
        log: () => {},
      }).readPullRequestHead("acme/web", 1),
  ],
  [
    "reviewReplies",
    ({ command, registry }) =>
      createGhReviewReplies({
        command,
        registry,
        timeoutMs: TIMEOUT_MS,
        pageCap: 1,
        maxStdoutBytes: MAX_STDOUT_BYTES,
        log: () => {},
      }).readRole("acme/web", "octocat"),
  ],
  [
    "reactions",
    ({ command, registry }) =>
      createGhReactions({
        command,
        registry,
        timeoutMs: TIMEOUT_MS,
        maxStdoutBytes: MAX_STDOUT_BYTES,
        log: () => {},
      }).addEyes({ subjectId: NODE }),
  ],
  [
    "replies",
    ({ command, registry }) =>
      createGhReplies({
        command,
        registry,
        timeoutMs: TIMEOUT_MS,
        maxStdoutBytes: MAX_STDOUT_BYTES,
        log: () => {},
      }).replyToThread({ threadId: NODE, body: "Thanks." }),
  ],
  [
    "issues",
    ({ command, registry }) =>
      createGhIssues({
        command,
        registry,
        timeoutMs: TIMEOUT_MS,
        pageCap: 1,
        maxStdoutBytes: MAX_STDOUT_BYTES,
        log: () => {},
      }).createLabel("acme/web", "afk"),
  ],
  [
    "mergeChecks",
    ({ command, registry }) =>
      createGhMergeChecks({
        command,
        registry,
        timeoutMs: TIMEOUT_MS,
        maxStdoutBytes: MAX_STDOUT_BYTES,
      }).readMergeCheckStates("acme/web", ["a".repeat(40)]),
  ],
  [
    "reviews",
    ({ command, registry }) =>
      createGhReviews({
        command,
        registry,
        timeoutMs: TIMEOUT_MS,
        pageCap: 1,
        maxStdoutBytes: MAX_STDOUT_BYTES,
        log: () => {},
      }).readViewerLogin(),
  ],
  [
    "repositoryCreator",
    ({ command, registry }) =>
      createGhRepositoryCreator({
        command,
        registry,
        env: {},
        timeoutMs: TIMEOUT_MS,
        maxStdoutBytes: MAX_STDOUT_BYTES,
      }).createPrivate("acme/kit"),
  ],
  [
    "reader",
    ({ command, registry }) =>
      createGhReader({
        command,
        registry,
        timeoutMs: TIMEOUT_MS,
        maxStdoutBytes: MAX_STDOUT_BYTES,
        log: () => {},
      }).listPullRequests("acme/web", { state: "open", limit: 1 }),
  ],
];

describe("the gh ports", () => {
  test.each(CALLS)("%s registers the gh that it runs", async (_name, call) => {
    const { registry, tracked } = countingRegistry();

    await call({ command: fakeGh(), registry });

    expect(tracked.count).toBeGreaterThan(0);
  });
});
