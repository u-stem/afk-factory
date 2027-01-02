import { describe, expect, test } from "bun:test";

import {
  MAX_REACTIONS_PER_ROUND,
  REACTION_PAUSE_MS,
} from "@/server/application/add-eyes-reactions";
import { marksOf } from "@/server/application/change-request-marks.test-support";
import { createCommentIntakeHolds } from "@/server/application/comment-intake-holds";
import type {
  CommentIntakeStore,
  ReceiveComments,
  ReceiveOutcome,
  SkippedComment,
} from "@/server/application/ports/comment-intake-store";
import type { CommentToRead } from "@/server/application/ports/github-comments";
import type { ReactAnswer } from "@/server/application/ports/github-reactions";
import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type {
  InReviewRun,
  Run,
} from "@/server/application/ports/run-repository";
import { createQueryBackoff } from "@/server/application/query-backoff";
import { RATE_LIMIT_BACKOFF_MS } from "@/server/application/rate-limit-backoff";
import { createReceiveGithubComments } from "@/server/application/receive-github-comments";
import type {
  ChangeRequest,
  ChangeRequestEntry,
} from "@/server/domain/change-request";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type { GhFailure } from "@/server/domain/gh-failure";
import {
  type GithubActor,
  type GithubCommentContent,
  type GithubCommentMeta,
  type GithubPullRequestComments,
  INTAKE_QUIET_PERIOD_MS,
  REQUEST_ENTRIES_MAX,
} from "@/server/domain/github-comment";
import { composeFindingAnswers } from "@/server/domain/github-reply";
import type {
  WorkItem,
  WorkItemKind,
  WorkItemStatus,
} from "@/server/domain/work-item";

const T0 = new Date("2026-12-09T00:00:00.000Z");
// 受け取りを動かした時刻。これより後に書かれたコメントを受け取る。
const ENABLED_AT = new Date("2026-12-09T01:00:00.000Z");
// コメントを書いた時刻と、最後に更新された時刻。静かな時間は、とうに過ぎている。
const WRITTEN_AT = new Date("2026-12-09T02:00:00.000Z");
const NOW = new Date(WRITTEN_AT.getTime() + 60 * 60 * 1000);
const HEAD = "a".repeat(40);
const ME = { kind: "user", id: "U_me" } as const;
const OTHER_USER = { kind: "user", id: "U_other" } as const;

function item(
  id: string,
  status: WorkItemStatus = "in_review",
  kind: WorkItemKind = "feature",
): WorkItem {
  return {
    id,
    source: "ui",
    number: 12,
    title: "Add search",
    kind,
    description: "",
    productId: null,
    repository: null,
    status,
    createdAt: T0,
    updatedAt: T0,
    position: 0,
    effectiveProductId: null,
  };
}

function run(
  id: string,
  workItemId: string,
  overrides: Partial<InReviewRun> = {},
): InReviewRun {
  return {
    extensionRepository: null,
    extensionSha: null,
    id,
    workItemId,
    attempt: 1,
    repository: "acme/web",
    branch: `feature/afk-${id}`,
    startedAt: T0,
    startSha: "a".repeat(40),
    phase: "publishing",
    fixCount: 0,
    result: "succeeded",
    failureKind: null,
    failureDetail: null,
    failedCheck: null,
    finishedAt: T0,
    activeMs: 1000,
    costUsd: 1,
    sessionId: "session-1",
    prNumber: 7,
    prUrl: "https://github.com/acme/web/pull/7",
    extensions: null,
    pauseReason: null,
    pausedAt: null,
    resumeAt: null,
    resumeRequestedAt: null,
    pausedMs: 0,
    defaultBranch: null,
    heldSha: null,
    heldAt: null,
    pushAllowedSha: null,
    pushAllowedAt: null,
    pushAllowedEntry: null,
    closeReason: null,
    closeEntry: null,
    humanCommitCount: null,
    originRunId: null,
    continuesRunId: null,
    baseSha: null,
    pushedSha: HEAD,
    report: null,
    reportUnreadable: false,
    reviewReport: null,
    reviewReportUnreadable: false,
    changeSummary: null,
    autoReviewReasons: null,
    targetSha: null,
    conflictHeadSha: null,
    placeKind: null,
    workItemKind: "feature",
    ...overrides,
  };
}

function meta(
  id: string,
  overrides: Partial<GithubCommentMeta> = {},
): GithubCommentMeta {
  return {
    kind: "issue_comment",
    id,
    databaseId: 100,
    createdAt: WRITTEN_AT,
    updatedAt: WRITTEN_AT,
    lastEditedAt: null,
    author: ME,
    editor: null,
    state: null,
    isMinimized: false,
    createdViaEmail: false,
    thread: null,
    ...overrides,
  };
}

function content(
  id: string,
  overrides: Partial<GithubCommentContent> = {},
): GithubCommentContent {
  return {
    kind: "issue_comment",
    id,
    updatedAt: WRITTEN_AT,
    editor: null,
    isMinimized: false,
    body: `Body of ${id}`,
    path: null,
    line: null,
    originalLine: null,
    startLine: null,
    diffHunk: null,
    commitOid: null,
    outdated: false,
    ...overrides,
  };
}

function snapshot(
  comments: readonly GithubCommentMeta[],
  overrides: Partial<GithubPullRequestComments> = {},
): GithubPullRequestComments {
  return {
    viewerId: "U_me",
    pullRequest: { id: "PR_1", author: ME, headSha: HEAD, state: "OPEN" },
    comments,
    truncated: false,
    ...overrides,
  };
}

function entry(
  id: string,
  overrides: Partial<ChangeRequestEntry> = {},
): ChangeRequestEntry {
  return {
    id,
    kind: "screen",
    github: null,
    body: `Body of ${id}`,
    reply: null,
    ...overrides,
  };
}

function githubEntry(
  id: string,
  overrides: Partial<ChangeRequestEntry> = {},
): ChangeRequestEntry {
  return entry(id, {
    kind: "issue_comment",
    github: {
      nodeId: `IC_${id}`,
      databaseId: 1,
      threadNodeId: null,
      path: null,
      line: null,
      originalLine: null,
      startLine: null,
      diffHunk: null,
      commitOid: null,
      outdated: false,
      inForeignThread: false,
      commentedAt: WRITTEN_AT,
    },
    ...overrides,
  });
}

function request(
  id: string,
  entries: readonly ChangeRequestEntry[],
  overrides: Partial<ChangeRequest> = {},
): ChangeRequest {
  return {
    id,
    workItemId: "item-1",
    originRunId: "run-1",
    entries,
    requestedAt: T0,
    runId: null,
    withdrawnAt: null,
    ...overrides,
  };
}

// GitHub のコメントだけで始まった、3回の修正の実行の依頼。新しい順。
const AUTOMATED = [
  request("req-3", [githubEntry("g3")], { runId: "run-r3" }),
  request("req-2", [githubEntry("g2")], { runId: "run-r2" }),
  request("req-1", [githubEntry("g1")], { runId: "run-r1" }),
];

type Pull = GithubAnswer<GithubPullRequestComments | null>;

type Options = {
  readonly items?: readonly WorkItem[];
  readonly runs?: readonly InReviewRun[];
  readonly pull?: Pull | ((fullName: string, number: number) => Pull);
  readonly contents?: readonly GithubCommentContent[];
  readonly contentsFailure?: GhFailure;
  /** 本文を GitHub に断られるコメントの ID。 */
  readonly refused?: readonly string[];
  readonly seen?: readonly string[];
  /** 人の依頼を挟まない修正の回数の上限。省くと、既定。 */
  readonly automatedRevisionLimit?: number;
  readonly started?: readonly ChangeRequest[];
  readonly queued?: ChangeRequest;
  readonly outcome?: ReceiveOutcome;
  readonly pushedSha?: string | null;
  /** ファクトリーが、この PR に push したコミット。省くと `HEAD` だけ。 */
  readonly pushedShas?: readonly string[];
  readonly findRun?: (id: string) => Run | undefined;
  /** ファクトリーが、この PR に書いたレビューと行のコメントの ID。省くと、なし。 */
  readonly factoryNodeIds?: readonly string[];
  /** 本文を読んでいる間に呼ぶ。待っている間に起きることを再現する。 */
  readonly duringRead?: () => void;
  /** リアクションをつけたときの答え。省くと、つけた。 */
  readonly reaction?: (subjectId: string) => ReactAnswer;
};

function setUp(options: Options = {}) {
  const items = options.items ?? [item("item-1")];
  const runs = options.runs ?? [run("run-1", "item-1")];
  const state = {
    now: NOW,
    queued: options.queued,
    started: options.started ?? [],
    pushedSha: options.pushedSha === undefined ? HEAD : options.pushedSha,
  };
  const calls: {
    pulls: [string, number][];
    reads: CommentToRead[][];
    skipped: SkippedComment[];
    received: ReceiveComments[];
    enabledAt: Date[];
    nudges: number;
    logs: string[];
    reacted: string[];
    pauses: number[];
    /** 受け取りと、リアクションが呼ばれた順。 */
    order: string[];
  } = {
    pulls: [],
    reads: [],
    skipped: [],
    received: [],
    enabledAt: [],
    nudges: 0,
    logs: [],
    reacted: [],
    pauses: [],
    order: [],
  };

  const holds = createCommentIntakeHolds();
  const backoff = createQueryBackoff();
  const ids = Array.from({ length: 100 }, (_, index) => `id-${index + 1}`);
  const receive = createReceiveGithubComments({
    runs: {
      listInReview: () => runs,
      lastPushedSha: () => state.pushedSha,
      pushedShas: () => options.pushedShas ?? [HEAD],
      findById: (id) => options.findRun?.(id),
    },
    workItems: { findById: (id) => items.find((found) => found.id === id) },
    changeRequests: {
      findQueued: () => state.queued,
      listMarksByPullRequest: (_workItemId, originRunId) =>
        marksOf(
          [
            ...(state.queued === undefined ? [] : [state.queued]),
            ...state.started,
          ],
          originRunId,
        ),
      findByRunId: (runId) =>
        state.started.find((started) => started.runId === runId),
    },
    reviewPosts: {
      factoryNodeIds: () => new Set(options.factoryNodeIds ?? []),
    },
    store: {
      enabledAt: (now) => {
        calls.enabledAt.push(now);
        return ENABLED_AT;
      },
      findSeen: (nodeIds) =>
        new Set(nodeIds.filter((id) => options.seen?.includes(id))),
      recordSkipped: (comments) => {
        calls.skipped.push(...comments);
      },
      receive: (input) => {
        calls.received.push(input);
        calls.order.push("receive");
        return (
          options.outcome ?? {
            kind: "created",
            nodeIds: input.entries.map((entry) => entry.github.nodeId),
          }
        );
      },
    } satisfies CommentIntakeStore,
    comments: {
      readPullRequest: async (fullName, number) => {
        calls.pulls.push([fullName, number]);
        const pull = options.pull ?? { ok: true, value: snapshot([]) };
        return typeof pull === "function" ? pull(fullName, number) : pull;
      },
      readContents: async (comments) => {
        calls.reads.push([...comments]);
        options.duringRead?.();
        if (options.contentsFailure !== undefined) {
          return { ok: false, failure: options.contentsFailure };
        }
        const wanted = new Set(comments.map((comment) => comment.id));
        return {
          ok: true,
          value: {
            contents: (options.contents ?? []).filter((found) =>
              wanted.has(found.id),
            ),
            refused: new Set(options.refused?.filter((id) => wanted.has(id))),
          },
        };
      },
    },
    reactions: {
      addEyes: async ({ subjectId }) => {
        calls.reacted.push(subjectId);
        calls.order.push("react");
        return options.reaction?.(subjectId) ?? { ok: true };
      },
    },
    holds,
    settings: {
      get: () => ({
        ...DEFAULT_FACTORY_SETTINGS,
        automatedRevisionLimit:
          options.automatedRevisionLimit ??
          DEFAULT_FACTORY_SETTINGS.automatedRevisionLimit,
      }),
    },
    backoff,
    clock: { now: () => state.now },
    idGenerator: { generate: () => ids.shift() ?? "unexpected" },
    onMayStart: () => {
      calls.nudges += 1;
      calls.order.push("start");
    },
    pause: async (ms) => {
      calls.pauses.push(ms);
    },
    log: (message) => {
      calls.logs.push(message);
    },
  });
  return { receive, calls, holds, backoff, state };
}

// 受け取る1件のコメント。印と本文を、同じ ID で作る。
function received(...ids: string[]): {
  pull: Pull;
  contents: GithubCommentContent[];
} {
  return {
    pull: { ok: true, value: snapshot(ids.map((id) => meta(id))) },
    contents: ids.map((id) => content(id)),
  };
}

describe("a comment that is received", () => {
  test("becomes an entry of a new change request", async () => {
    const world = setUp(received("IC_1"));

    await world.receive();

    expect(
      world.calls.received.map((call) => ({
        workItemId: call.workItemId,
        originRunId: call.originRunId,
        entries: call.entries.map(({ kind, body, github }) => ({
          kind,
          body,
          nodeId: github.nodeId,
          databaseId: github.databaseId,
          commentedAt: github.commentedAt,
        })),
        maxEntries: call.maxEntries,
        at: call.at,
      })),
    ).toEqual([
      {
        workItemId: "item-1",
        originRunId: "run-1",
        entries: [
          {
            kind: "issue_comment",
            body: "Body of IC_1",
            nodeId: "IC_1",
            databaseId: 100,
            commentedAt: WRITTEN_AT,
          },
        ],
        maxEntries: REQUEST_ENTRIES_MAX,
        at: NOW,
      },
    ]);
  });

  test("asks GitHub for the pull request of the latest run that made it", async () => {
    const world = setUp(received("IC_1"));

    await world.receive();

    expect(world.calls.pulls).toEqual([["acme/web", 7]]);
  });

  test("keeps the position of a review comment", async () => {
    const thread = {
      id: "PRRT_1",
      rootId: "PRRC_root",
      resolved: false,
      authors: [ME],
    };
    const world = setUp({
      pushedShas: ["abc"],
      pull: {
        ok: true,
        value: snapshot([
          meta("PRRC_1", {
            kind: "review_comment",
            state: "SUBMITTED",
            thread,
          }),
        ]),
      },
      contents: [
        content("PRRC_1", {
          kind: "review_comment",
          path: "src/a.ts",
          line: 12,
          originalLine: 10,
          startLine: 9,
          diffHunk: "@@ -1 +1 @@",
          commitOid: "abc",
          outdated: true,
        }),
      ],
    });

    await world.receive();

    expect(world.calls.received[0]?.entries[0]).toMatchObject({
      kind: "review_comment",
      github: {
        threadNodeId: "PRRT_1",
        path: "src/a.ts",
        line: 12,
        originalLine: 10,
        startLine: 9,
        diffHunk: "@@ -1 +1 @@",
        commitOid: "abc",
        outdated: true,
      },
    });
  });

  describe("the position of a review comment on a commit that the factory did not push", () => {
    function onCommit(commitOid: string | null) {
      return setUp({
        pushedShas: ["abc"],
        pull: {
          ok: true,
          value: snapshot([
            meta("PRRC_1", {
              kind: "review_comment",
              state: "SUBMITTED",
              thread: {
                id: "PRRT_1",
                rootId: "PRRC_root",
                resolved: false,
                authors: [ME],
              },
            }),
          ]),
        },
        contents: [
          content("PRRC_1", {
            kind: "review_comment",
            body: "Rename it.",
            path: "src/a.ts",
            line: 12,
            diffHunk: "@@ -1 +1 @@",
            commitOid,
          }),
        ],
      });
    }

    test.each([
      ["a commit of someone else", "def"],
      ["no commit", null],
    ])("drops the path and the hunk of a comment on %s", async (_case, oid) => {
      const world = onCommit(oid);

      await world.receive();

      expect(world.calls.received[0]?.entries[0]?.github).toMatchObject({
        path: null,
        diffHunk: null,
      });
    });

    test("still receives the body of such a comment", async () => {
      const world = onCommit("def");

      await world.receive();

      expect(world.calls.received[0]?.entries[0]?.body).toBe("Rename it.");
    });

    test("keeps the line of such a comment", async () => {
      const world = onCommit("def");

      await world.receive();

      expect(world.calls.received[0]?.entries[0]?.github.line).toBe(12);
    });

    test("keeps the path and the hunk of a comment on a commit that the factory pushed", async () => {
      const world = onCommit("abc");

      await world.receive();

      expect(world.calls.received[0]?.entries[0]?.github).toMatchObject({
        path: "src/a.ts",
        diffHunk: "@@ -1 +1 @@",
      });
    });
  });

  test("takes the oldest comments first", async () => {
    const early = new Date(WRITTEN_AT.getTime() - 1000);
    const world = setUp({
      pull: {
        ok: true,
        value: snapshot([
          meta("IC_late"),
          meta("IC_early", { createdAt: early, updatedAt: early }),
        ]),
      },
      contents: [content("IC_late"), content("IC_early", { updatedAt: early })],
    });

    await world.receive();

    expect(
      world.calls.received[0]?.entries.map((e) => e.github.nodeId),
    ).toEqual(["IC_early", "IC_late"]);
  });

  test("breaks a tie of the time by the ID", async () => {
    const world = setUp({
      pull: {
        ok: true,
        value: snapshot([meta("IC_b"), meta("IC_a")]),
      },
      contents: [content("IC_a"), content("IC_b")],
    });

    await world.receive();

    expect(world.calls.reads[0]?.map((comment) => comment.id)).toEqual([
      "IC_a",
      "IC_b",
    ]);
  });

  test("asks the factory to look for a start after it created a request", async () => {
    const world = setUp(received("IC_1"));

    await world.receive();

    expect(world.calls.nudges).toBe(1);
  });

  test("does not ask for a start after it only added to a queued request", async () => {
    const world = setUp({
      ...received("IC_1"),
      queued: request("req-0", [entry("e-0")]),
      outcome: { kind: "appended", nodeIds: ["IC_1"] },
    });

    await world.receive();

    expect(world.calls.nudges).toBe(0);
  });

  test("starts the first round of the receipt at the time that the store gave", async () => {
    const world = setUp(received("IC_1"));

    await world.receive();

    expect(world.calls.enabledAt).toEqual([NOW]);
  });

  test("logs what it received", async () => {
    const world = setUp(received("IC_1"));

    await world.receive();

    expect(world.calls.logs).toEqual([
      "Received 1 GitHub comment(s) of acme/web#7 into a change request",
    ]);
  });

  test("logs nothing when the store wrote nothing", async () => {
    const world = setUp({ ...received("IC_1"), outcome: { kind: "none" } });

    await world.receive();

    expect(world.calls.logs).toEqual([]);
  });

  test("does not ask for a start when the store refused", async () => {
    const world = setUp({ ...received("IC_1"), outcome: { kind: "refused" } });

    await world.receive();

    expect(world.calls.nudges).toBe(0);
  });
});

// 関所ごとに、受け取らないことを1つずつ確かめる。受け取らないコメントは、本文を読む問い合わせにも載せない。
describe("the gates that keep a comment out", () => {
  const MINE = "IC_mine";
  function withBlocked(blocked: GithubCommentMeta) {
    return setUp({
      pull: { ok: true, value: snapshot([blocked, meta(MINE)]) },
      contents: [content(MINE), content(blocked.id)],
    });
  }

  test.each([
    ["written by another user", { author: OTHER_USER }],
    ["written by a bot", { author: { kind: "other" } }],
    ["edited by another user", { editor: OTHER_USER }],
    ["edited by a bot", { editor: { kind: "other" } }],
    ["minimized", { isMinimized: true }],
    ["created via email", { createdViaEmail: true }],
    [
      "written before the receipt was enabled",
      {
        createdAt: new Date(ENABLED_AT.getTime() - 1),
        updatedAt: new Date(ENABLED_AT.getTime() - 1),
      },
    ],
  ] as const)("does not read a comment %s", async (_case, overrides) => {
    const world = withBlocked(meta("IC_blocked", overrides));

    await world.receive();

    expect(world.calls.reads[0]?.map((comment) => comment.id)).toEqual([MINE]);
  });

  test("does not read a review comment that is a draft", async () => {
    const world = withBlocked(
      meta("PRRC_draft", { kind: "review_comment", state: "PENDING" }),
    );

    await world.receive();

    expect(world.calls.reads[0]?.map((comment) => comment.id)).toEqual([MINE]);
  });

  test("does not read a review that is a draft", async () => {
    const world = withBlocked(
      meta("PRR_draft", { kind: "review", state: "PENDING" }),
    );

    await world.receive();

    expect(world.calls.reads[0]?.map((comment) => comment.id)).toEqual([MINE]);
  });

  test("reads a review that was submitted", async () => {
    const world = setUp({
      pull: {
        ok: true,
        value: snapshot([
          meta("PRR_1", { kind: "review", state: "COMMENTED" }),
        ]),
      },
      contents: [content("PRR_1", { kind: "review" })],
    });

    await world.receive();

    expect(world.calls.reads[0]?.map((comment) => comment.id)).toEqual([
      "PRR_1",
    ]);
  });

  test("does not read a comment of a thread that is resolved", async () => {
    const world = withBlocked(
      meta("PRRC_done", {
        kind: "review_comment",
        state: "SUBMITTED",
        thread: {
          id: "PRRT_1",
          rootId: "PRRC_root",
          resolved: true,
          authors: [{ kind: "user", id: "U_me" }],
        },
      }),
    );

    await world.receive();

    expect(world.calls.reads[0]?.map((comment) => comment.id)).toEqual([MINE]);
  });

  test("records a comment of a resolved thread as skipped", async () => {
    const world = withBlocked(
      meta("PRRC_done", {
        kind: "review_comment",
        state: "SUBMITTED",
        thread: {
          id: "PRRT_1",
          rootId: "PRRC_root",
          resolved: true,
          authors: [{ kind: "user", id: "U_me" }],
        },
      }),
    );

    await world.receive();

    expect(world.calls.skipped).toEqual([
      { kind: "review_comment", nodeId: "PRRC_done" },
    ]);
  });

  test("records a reply under a comment of the review of the factory as skipped, and does not read it", async () => {
    const world = setUp({
      factoryNodeIds: ["PRRC_root"],
      pull: {
        ok: true,
        value: snapshot([
          meta("PRRC_reply", {
            kind: "review_comment",
            state: "SUBMITTED",
            thread: {
              id: "PRRT_1",
              rootId: "PRRC_root",
              resolved: false,
              authors: [{ kind: "user", id: "U_me" }],
            },
          }),
          meta(MINE),
        ]),
      },
      contents: [content(MINE)],
    });

    await world.receive();

    expect([
      world.calls.skipped,
      world.calls.reads[0]?.map((comment) => comment.id),
    ]).toEqual([[{ kind: "review_comment", nodeId: "PRRC_reply" }], [MINE]]);
  });

  test("neither records nor reads the reply that the factory posted in a resolved thread of its finding", async () => {
    const world = setUp({
      factoryNodeIds: ["PRRC_root"],
      seen: ["PRRC_posted"],
      pull: {
        ok: true,
        value: snapshot([
          meta("PRRC_posted", {
            kind: "review_comment",
            state: "SUBMITTED",
            thread: {
              id: "PRRT_1",
              rootId: "PRRC_root",
              resolved: true,
              authors: [{ kind: "user", id: "U_me" }],
            },
          }),
          meta(MINE),
        ]),
      },
      contents: [content(MINE)],
    });

    await world.receive();

    expect([
      world.calls.skipped,
      world.calls.reads[0]?.map((comment) => comment.id),
    ]).toEqual([[], [MINE]]);
  });

  test("does not read the reply of the factory in a resolved thread of its finding even when the ledger lost it", async () => {
    const world = setUp({
      factoryNodeIds: ["PRRC_root"],
      pull: {
        ok: true,
        value: snapshot([
          meta("PRRC_posted", {
            kind: "review_comment",
            state: "SUBMITTED",
            thread: {
              id: "PRRT_1",
              rootId: "PRRC_root",
              resolved: true,
              authors: [{ kind: "user", id: "U_me" }],
            },
          }),
          meta(MINE),
        ]),
      },
      contents: [content(MINE)],
    });

    await world.receive();

    expect(world.calls.reads[0]?.map((comment) => comment.id)).toEqual([MINE]);
  });

  test("does not record the comments of other gates as skipped", async () => {
    const world = withBlocked(meta("IC_blocked", { author: OTHER_USER }));

    await world.receive();

    expect(world.calls.skipped).toEqual([]);
  });

  test("does not read a comment that the ledger holds", async () => {
    const world = setUp({ ...received(MINE, "IC_old"), seen: ["IC_old"] });

    await world.receive();

    expect(world.calls.reads[0]?.map((comment) => comment.id)).toEqual([MINE]);
  });

  test("does not read a comment that the ledger holds even when it was edited later", async () => {
    const edited = new Date(WRITTEN_AT.getTime() + 1000);
    const world = setUp({
      pull: {
        ok: true,
        value: snapshot([meta("IC_old", { updatedAt: edited })]),
      },
      contents: [content("IC_old", { updatedAt: edited })],
      seen: ["IC_old"],
    });

    await world.receive();

    expect(world.calls.reads).toEqual([]);
  });

  test("does not record again a resolved comment that the ledger holds", async () => {
    const world = setUp({
      pull: {
        ok: true,
        value: snapshot([
          meta("PRRC_done", {
            kind: "review_comment",
            state: "SUBMITTED",
            thread: {
              id: "PRRT_1",
              rootId: "PRRC_root",
              resolved: true,
              authors: [{ kind: "user", id: "U_me" }],
            },
          }),
        ]),
      },
      seen: ["PRRC_done"],
    });

    await world.receive();

    expect(world.calls.skipped).toEqual([]);
  });

  test.each([
    ["an empty body", " \n"],
    [
      "a body that starts with the hidden marker of a post of the factory",
      "<!-- afktory -->\nDone.",
    ],
    [
      "a body that starts with the first line of the older posts of the factory",
      "[自動返信] Done.",
    ],
  ])("records a comment with %s as skipped", async (_case, body) => {
    const world = setUp({
      pull: {
        ok: true,
        value: snapshot([
          meta("PRR_1", { kind: "review", state: "COMMENTED" }),
        ]),
      },
      contents: [content("PRR_1", { kind: "review", body })],
    });

    await world.receive();

    expect(world.calls.skipped).toEqual([{ kind: "review", nodeId: "PRR_1" }]);
  });

  test("does not receive a comment with an empty body", async () => {
    const world = setUp({
      pull: {
        ok: true,
        value: snapshot([
          meta("PRR_1", { kind: "review", state: "COMMENTED" }),
        ]),
      },
      contents: [content("PRR_1", { kind: "review", body: "" })],
    });

    await world.receive();

    expect(world.calls.received).toEqual([]);
  });

  test("does not receive a comment that starts with the hidden marker of a post of the factory", async () => {
    const world = setUp({
      ...received("IC_1"),
      contents: [content("IC_1", { body: "<!-- afktory -->\nDone." })],
    });

    await world.receive();

    expect(world.calls.received).toEqual([]);
  });
});

describe("the answers to the findings in the review body that the factory wrote in the conversation", () => {
  test("are not received as a request", async () => {
    const world = setUp({
      ...received("IC_1"),
      contents: [
        content("IC_1", {
          body: composeFindingAnswers({
            reviewLink:
              "https://github.com/acme/web/pull/7#pullrequestreview-9",
            answers: [
              {
                id: "f1",
                label: "must",
                title: "Guard",
                head: "**💬 質問に回答します**",
                body: "Rename it to `load`.",
              },
            ],
          }),
        }),
      ],
    });

    await world.receive();

    expect(world.calls.received).toEqual([]);
  });
});

describe("the reaction of eyes to the comments that were received", () => {
  test("is added to the comment that became an entry", async () => {
    const world = setUp(received("IC_1"));

    await world.receive();

    expect(world.calls.reacted).toEqual(["IC_1"]);
  });

  test("is added to every comment that was received, oldest first", async () => {
    const world = setUp({
      pull: {
        ok: true,
        value: snapshot([
          meta("IC_2", { createdAt: new Date(WRITTEN_AT.getTime() + 1) }),
          meta("IC_1"),
        ]),
      },
      contents: [content("IC_1"), content("IC_2")],
    });

    await world.receive();

    expect(world.calls.reacted).toEqual(["IC_1", "IC_2"]);
  });

  test("is added after the request was written and the start was asked for", async () => {
    const world = setUp(received("IC_1"));

    await world.receive();

    expect(world.calls.order).toEqual(["receive", "start", "react"]);
  });

  test("is added to the comment that was appended to a queued request", async () => {
    const world = setUp({
      ...received("IC_1"),
      queued: request("req-0", [entry("e-0")]),
      outcome: { kind: "appended", nodeIds: ["IC_1"] },
    });

    await world.receive();

    expect(world.calls.reacted).toEqual(["IC_1"]);
  });

  test("is added only to the comments that the store wrote", async () => {
    const world = setUp({
      ...received("IC_1", "IC_2"),
      outcome: { kind: "created", nodeIds: ["IC_1"] },
    });

    await world.receive();

    expect(world.calls.reacted).toEqual(["IC_1"]);
  });

  test("is not added when the store wrote nothing", async () => {
    const world = setUp({
      ...received("IC_1"),
      outcome: { kind: "none" },
    });

    await world.receive();

    expect(world.calls.reacted).toEqual([]);
  });

  test("is not added when the store refused the write", async () => {
    const world = setUp({
      ...received("IC_1"),
      outcome: { kind: "refused" },
    });

    await world.receive();

    expect(world.calls.reacted).toEqual([]);
  });

  test("is not added to a comment that was skipped", async () => {
    const world = setUp({
      pull: {
        ok: true,
        value: snapshot([meta("IC_1")]),
      },
      contents: [content("IC_1", { body: "<!-- afktory -->\nDone." })],
    });

    await world.receive();

    expect(world.calls.reacted).toEqual([]);
  });

  test("is not added to a comment that is already known", async () => {
    const world = setUp({ ...received("IC_1"), seen: ["IC_1"] });

    await world.receive();

    expect(world.calls.reacted).toEqual([]);
  });

  test("does not undo the request when the reaction fails", async () => {
    const world = setUp({
      ...received("IC_1"),
      reaction: () => ({ ok: false, outcome: "rejected" }),
    });

    await world.receive();

    expect(world.calls.received).toHaveLength(1);
  });

  test("goes on to the next pull request when the reaction fails", async () => {
    const world = setUp({
      items: [item("item-1"), item("item-2")],
      runs: [run("run-1", "item-1"), run("run-2", "item-2", { prNumber: 8 })],
      pull: () => ({
        ok: true,
        value: snapshot([meta("IC_1")]),
      }),
      contents: [content("IC_1")],
      reaction: () => ({ ok: false, outcome: "unknown" }),
    });

    await world.receive();

    expect(world.calls.pulls).toHaveLength(2);
  });

  test("makes the intake wait for the backoff when GitHub limits the rate", async () => {
    const world = setUp({
      ...received("IC_1"),
      reaction: () => ({ ok: false, outcome: "rate_limited" }),
    });

    await world.receive();

    expect(world.backoff.untilMs()).toBe(NOW.getTime() + RATE_LIMIT_BACKOFF_MS);
  });

  describe("across the pull requests of a round", () => {
    const ids = (prefix: string, count: number) =>
      Array.from({ length: count }, (_, index) => `${prefix}_${index}`);

    function twoPullRequests(count: number) {
      const first = ids("IC_7", count);
      const second = ids("IC_8", count);
      return setUp({
        items: [item("item-1"), item("item-2")],
        runs: [run("run-1", "item-1"), run("run-2", "item-2", { prNumber: 8 })],
        pull: (_fullName, number) => ({
          ok: true,
          value: snapshot(
            (number === 7 ? first : second).map((id) => meta(id)),
          ),
        }),
        contents: [...first, ...second].map((id) => content(id)),
      });
    }

    test("counts the reactions of every pull request against one limit", async () => {
      const world = twoPullRequests(6);

      await world.receive();

      expect(world.calls.reacted).toHaveLength(MAX_REACTIONS_PER_ROUND);
    });

    test("reacts to the first pull request first", async () => {
      const world = twoPullRequests(6);

      await world.receive();

      expect(world.calls.reacted.slice(0, 6)).toEqual(ids("IC_7", 6));
    });

    test("pauses between the last reaction of a pull request and the first of the next", async () => {
      const world = twoPullRequests(1);

      await world.receive();

      expect(world.calls.pauses).toEqual([REACTION_PAUSE_MS]);
    });

    test("starts the count again in the next round, for the comments that the fake does not remember", async () => {
      const world = twoPullRequests(6);
      await world.receive();
      world.calls.reacted.length = 0;
      world.state.now = new Date(NOW.getTime() + 1000);

      await world.receive();

      expect(world.calls.reacted).toHaveLength(MAX_REACTIONS_PER_ROUND);
    });
  });

  test("pauses between two reactions", async () => {
    const world = setUp(received("IC_1", "IC_2"));

    await world.receive();

    expect(world.calls.pauses).toEqual([REACTION_PAUSE_MS]);
  });

  test("does not put the ID of the comment in the log", async () => {
    const world = setUp({
      ...received("IC_1"),
      reaction: () => ({ ok: false, outcome: "rejected" }),
    });

    await world.receive();

    expect(world.calls.logs.join("\n")).not.toContain("IC_1");
  });
});

describe("the comments of the viewer beside the text of others", () => {
  function reviewComment(
    id: string,
    authors: readonly GithubActor[],
    overrides: Partial<GithubCommentMeta> = {},
  ) {
    return meta(id, {
      kind: "review_comment",
      state: "SUBMITTED",
      thread: { id: "PRRT_1", rootId: "PRRC_root", resolved: false, authors },
      ...overrides,
    });
  }

  test("reads a review comment of the viewer in a thread where someone else wrote", async () => {
    const world = setUp({
      pull: {
        ok: true,
        value: snapshot([reviewComment("PRRC_1", [ME, OTHER_USER])]),
      },
      contents: [content("PRRC_1", { kind: "review_comment" })],
    });

    await world.receive();

    expect(world.calls.reads[0]?.map((comment) => comment.id)).toEqual([
      "PRRC_1",
    ]);
  });

  test("receives a review comment of the viewer in a thread where someone else wrote", async () => {
    const world = setUp({
      pull: {
        ok: true,
        value: snapshot([reviewComment("PRRC_1", [ME, OTHER_USER])]),
      },
      contents: [
        content("PRRC_1", { kind: "review_comment", body: "Rename it." }),
      ],
    });

    await world.receive();

    expect(world.calls.received[0]?.entries.map((entry) => entry.body)).toEqual(
      ["Rename it."],
    );
  });

  describe("what is kept of a reply in a thread that someone else wrote in", () => {
    function reply(commitOid: string | null, authors = [OTHER_USER, ME]) {
      return setUp({
        pushedShas: ["abc"],
        pull: {
          ok: true,
          value: snapshot([reviewComment("PRRC_1", authors)]),
        },
        contents: [
          content("PRRC_1", {
            kind: "review_comment",
            body: "OK, please do that.",
            path: "src/a.ts",
            line: 12,
            originalLine: 10,
            diffHunk: "@@ -1 +1 @@",
            commitOid,
          }),
        ],
      });
    }

    test("is marked in the entry", async () => {
      const world = reply("abc");

      await world.receive();

      expect(world.calls.received[0]?.entries[0]?.github.inForeignThread).toBe(
        true,
      );
    });

    test("keeps the place of a comment on a commit that the factory pushed", async () => {
      const world = reply("abc");

      await world.receive();

      expect(world.calls.received[0]?.entries[0]?.github).toMatchObject({
        path: "src/a.ts",
        line: 12,
        diffHunk: "@@ -1 +1 @@",
      });
    });

    test.each([
      ["a commit of someone else", "def"],
      ["no commit", null],
    ])("drops the whole place of a comment on %s", async (_case, oid) => {
      const world = reply(oid);

      await world.receive();

      expect(world.calls.received[0]?.entries[0]?.github).toMatchObject({
        path: null,
        line: null,
        originalLine: null,
        startLine: null,
        diffHunk: null,
      });
    });

    test("still receives the text of such a comment", async () => {
      const world = reply("def");

      await world.receive();

      expect(
        world.calls.received[0]?.entries.map((entry) => entry.body),
      ).toEqual(["OK, please do that."]);
    });

    test("is not marked in a thread that only the viewer wrote in", async () => {
      const world = reply("abc", [ME, ME]);

      await world.receive();

      expect(world.calls.received[0]?.entries[0]?.github.inForeignThread).toBe(
        false,
      );
    });

    test("is not marked for the first comment of the viewer, even when someone else replied", async () => {
      const world = setUp({
        pull: {
          ok: true,
          value: snapshot([
            reviewComment("PRRC_root", [ME, OTHER_USER], {
              thread: {
                id: "PRRT_1",
                rootId: "PRRC_root",
                resolved: false,
                authors: [ME, OTHER_USER],
              },
            }),
          ]),
        },
        contents: [content("PRRC_root", { kind: "review_comment" })],
      });

      await world.receive();

      expect(world.calls.received[0]?.entries[0]?.github.inForeignThread).toBe(
        false,
      );
    });
  });

  test("neither reads nor records a comment of a thread whose first comment cannot be read", async () => {
    const world = setUp({
      pull: {
        ok: true,
        value: snapshot([
          reviewComment("PRRC_1", [ME], {
            thread: {
              id: "PRRT_1",
              rootId: null,
              resolved: false,
              authors: [ME],
            },
          }),
        ]),
      },
      contents: [content("PRRC_1", { kind: "review_comment" })],
    });

    await world.receive();

    expect([world.calls.reads, world.calls.skipped]).toEqual([[], []]);
  });

  test("does not read the comment of someone else in the same thread", async () => {
    const world = setUp({
      pull: {
        ok: true,
        value: snapshot([
          reviewComment("PRRC_1", [ME, OTHER_USER]),
          reviewComment("PRRC_o", [ME, OTHER_USER], { author: OTHER_USER }),
        ]),
      },
      contents: [content("PRRC_1", { kind: "review_comment" })],
    });

    await world.receive();

    expect(world.calls.reads.flat().map((comment) => comment.id)).toEqual([
      "PRRC_1",
    ]);
  });

  test("does not block the comment of the viewer with a comment of someone else that came first", async () => {
    const world = setUp({
      pull: {
        ok: true,
        value: snapshot([
          reviewComment("PRRC_o", [OTHER_USER, ME], {
            author: OTHER_USER,
            createdAt: new Date(WRITTEN_AT.getTime() - 1000),
          }),
          reviewComment("PRRC_1", [OTHER_USER, ME]),
        ]),
      },
      contents: [
        content("PRRC_1", { kind: "review_comment", body: "Rename it." }),
      ],
    });

    await world.receive();

    expect(world.calls.received[0]?.entries.map((entry) => entry.body)).toEqual(
      ["Rename it."],
    );
  });

  test("does not record the comment of someone else as skipped", async () => {
    const world = setUp({
      pull: {
        ok: true,
        value: snapshot([
          reviewComment("PRRC_o", [ME, OTHER_USER], { author: OTHER_USER }),
        ]),
      },
    });

    await world.receive();

    expect(world.calls.skipped).toEqual([]);
  });

  test("does not read the comment of a bot in the thread", async () => {
    const world = setUp({
      pull: {
        ok: true,
        value: snapshot([
          reviewComment("PRRC_b", [ME, { kind: "other" }], {
            author: { kind: "other" },
          }),
        ]),
      },
    });

    await world.receive();

    expect(world.calls.reads).toEqual([]);
  });

  const QUOTING = "> Rename the file.\nDo it.";

  function quoting(commenters: readonly GithubCommentMeta[]) {
    return setUp({
      pull: {
        ok: true,
        value: snapshot([meta("IC_1"), ...commenters]),
      },
      contents: [content("IC_1", { body: QUOTING })],
    });
  }

  test("receives an issue comment that quotes when someone else commented", async () => {
    const world = quoting([meta("IC_other", { author: OTHER_USER })]);

    await world.receive();

    expect(world.calls.received[0]?.entries.map((entry) => entry.body)).toEqual(
      [QUOTING],
    );
  });

  test("does not record an issue comment that quotes as skipped", async () => {
    const world = quoting([meta("IC_other", { author: OTHER_USER })]);

    await world.receive();

    expect(world.calls.skipped).toEqual([]);
  });

  test("receives an issue comment that quotes when nobody else commented", async () => {
    const world = quoting([]);

    await world.receive();

    expect(world.calls.received[0]?.entries.map((entry) => entry.body)).toEqual(
      [QUOTING],
    );
  });

  test("receives a review body that quotes when someone else commented", async () => {
    const world = setUp({
      pull: {
        ok: true,
        value: snapshot([
          meta("PRR_1", { kind: "review", state: "COMMENTED" }),
          meta("PRR_o", {
            kind: "review",
            state: "APPROVED",
            author: OTHER_USER,
          }),
        ]),
      },
      contents: [content("PRR_1", { kind: "review", body: QUOTING })],
    });

    await world.receive();

    expect(world.calls.received[0]?.entries.map((entry) => entry.body)).toEqual(
      [QUOTING],
    );
  });

  test("does not read the text of someone else even when the viewer quotes it", async () => {
    const world = quoting([meta("IC_other", { author: OTHER_USER })]);

    await world.receive();

    expect(world.calls.reads.flat().map((comment) => comment.id)).toEqual([
      "IC_1",
    ]);
  });

  test("does not put the text of a comment in the log", async () => {
    const world = quoting([meta("IC_other", { author: OTHER_USER })]);

    await world.receive();

    expect(world.calls.logs.join("\n")).not.toContain("Rename the file");
  });
});

describe("the gates of the pull request", () => {
  test("does not read anything of a pull request that someone else created", async () => {
    const world = setUp({
      pull: {
        ok: true,
        value: snapshot([meta("IC_1")], {
          pullRequest: {
            id: "PR_1",
            author: OTHER_USER,
            headSha: HEAD,
            state: "OPEN",
          },
        }),
      },
      contents: [content("IC_1")],
    });

    await world.receive();

    expect(world.calls.reads).toEqual([]);
  });

  test("does not read anything of a pull request that a bot created", async () => {
    const world = setUp({
      pull: {
        ok: true,
        value: snapshot([meta("IC_1")], {
          pullRequest: {
            id: "PR_1",
            author: { kind: "other" },
            headSha: HEAD,
            state: "OPEN",
          },
        }),
      },
      contents: [content("IC_1")],
    });

    await world.receive();

    expect(world.calls.reads).toEqual([]);
  });

  test("does not read anything of a pull request that is not open", async () => {
    const world = setUp({
      pull: {
        ok: true,
        value: snapshot([meta("IC_1")], {
          pullRequest: {
            id: "PR_1",
            author: ME,
            headSha: HEAD,
            state: "MERGED",
          },
        }),
      },
      contents: [content("IC_1")],
    });

    await world.receive();

    expect(world.calls.reads).toEqual([]);
  });

  test("holds the receipt when someone else pushed to the pull request", async () => {
    const world = setUp({
      ...received("IC_1"),
      pushedSha: "b".repeat(40),
    });

    await world.receive();

    expect([world.calls.reads, world.holds.holdOf("item-1")]).toEqual([
      [],
      "head",
    ]);
  });

  test("holds the receipt when the factory has no record of what it pushed", async () => {
    const world = setUp({ ...received("IC_1"), pushedSha: null });

    await world.receive();

    expect(world.holds.holdOf("item-1")).toBe("head");
  });

  test("logs the hold once", async () => {
    const world = setUp({ ...received("IC_1"), pushedSha: "b".repeat(40) });

    await world.receive();
    await world.receive();

    expect(world.calls.logs).toEqual([
      "Paused the GitHub comments of acme/web#7: the head is not the commit that the factory pushed last",
    ]);
  });

  test("releases the hold once the head is the pushed commit again", async () => {
    const world = setUp({ ...received("IC_1"), pushedSha: "b".repeat(40) });
    await world.receive();
    const resumed = setUp({ ...received("IC_1") });
    resumed.holds.set("item-1", "head");

    await resumed.receive();

    expect(resumed.holds.holdOf("item-1")).toBeNull();
  });

  test("does not hold the receipt because of a pull request that is not open", async () => {
    const world = setUp({
      pull: {
        ok: true,
        value: snapshot([], {
          pullRequest: {
            id: "PR_1",
            author: ME,
            headSha: "c".repeat(40),
            state: "CLOSED",
          },
        }),
      },
    });

    await world.receive();

    expect(world.holds.holdOf("item-1")).toBeNull();
  });
});

describe("the quiet period", () => {
  function updatedAgo(ms: number) {
    const updatedAt = new Date(NOW.getTime() - ms);
    return setUp({
      pull: { ok: true, value: snapshot([meta("IC_1", { updatedAt })]) },
      contents: [content("IC_1", { updatedAt })],
    });
  }

  test("waits while the newest comment was updated less than two minutes ago", async () => {
    const world = updatedAgo(INTAKE_QUIET_PERIOD_MS - 1);

    await world.receive();

    expect(world.calls.reads).toEqual([]);
  });

  test("receives a comment that was updated two minutes ago", async () => {
    const world = updatedAgo(INTAKE_QUIET_PERIOD_MS);

    await world.receive();

    expect(world.calls.received).toHaveLength(1);
  });

  test("waits for the older comments too while a newer one is not quiet yet", async () => {
    const recent = new Date(NOW.getTime() - 1000);
    const world = setUp({
      pull: {
        ok: true,
        value: snapshot([
          meta("IC_old"),
          meta("IC_new", { updatedAt: recent }),
        ]),
      },
      contents: [content("IC_old"), content("IC_new", { updatedAt: recent })],
    });

    await world.receive();

    expect(world.calls.reads).toEqual([]);
  });

  test("does not wait for a comment that the ledger holds", async () => {
    const recent = new Date(NOW.getTime() - 1000);
    const world = setUp({
      pull: {
        ok: true,
        value: snapshot([
          meta("IC_old"),
          meta("IC_new", { updatedAt: recent }),
        ]),
      },
      contents: [content("IC_old")],
      seen: ["IC_new"],
    });

    await world.receive();

    expect(world.calls.received).toHaveLength(1);
  });
});

describe("the text of a comment", () => {
  test("does not receive a comment that was edited after its marks were read", async () => {
    const world = setUp({
      pull: { ok: true, value: snapshot([meta("IC_1")]) },
      contents: [
        content("IC_1", { updatedAt: new Date(WRITTEN_AT.getTime() + 1000) }),
      ],
    });

    await world.receive();

    expect(world.calls.received).toEqual([]);
  });

  test("does not record a comment that was edited after its marks were read", async () => {
    const world = setUp({
      pull: { ok: true, value: snapshot([meta("IC_1")]) },
      contents: [
        content("IC_1", { updatedAt: new Date(WRITTEN_AT.getTime() + 1000) }),
      ],
    });

    await world.receive();

    expect(world.calls.skipped).toEqual([]);
  });

  test("does not receive a comment that was deleted", async () => {
    const world = setUp({
      pull: { ok: true, value: snapshot([meta("IC_1")]) },
      contents: [],
    });

    await world.receive();

    expect(world.calls.received).toEqual([]);
  });

  test("receives the others when one comment was deleted", async () => {
    const world = setUp({
      pull: { ok: true, value: snapshot([meta("IC_1"), meta("IC_2")]) },
      contents: [content("IC_2")],
    });

    await world.receive();

    expect(
      world.calls.received[0]?.entries.map((e) => e.github.nodeId),
    ).toEqual(["IC_2"]);
  });

  test("receives the others and records nothing of a comment that GitHub refuses", async () => {
    const world = setUp({
      pull: { ok: true, value: snapshot([meta("IC_1"), meta("IC_2")]) },
      contents: [content("IC_2")],
      refused: ["IC_1"],
    });

    await world.receive();

    expect([
      world.calls.received[0]?.entries.map((e) => e.github.nodeId),
      world.calls.skipped,
    ]).toEqual([["IC_2"], []]);
  });

  test("receives a readable comment in the next round when a refused one took the only room", async () => {
    const world = setUp({
      pull: { ok: true, value: snapshot([meta("IC_1"), meta("IC_2")]) },
      contents: [content("IC_2")],
      refused: ["IC_1"],
      queued: request(
        "req-0",
        Array.from({ length: REQUEST_ENTRIES_MAX - 1 }, (_, index) =>
          entry(`e-${index}`),
        ),
      ),
    });

    await world.receive();
    await world.receive();

    expect([
      world.calls.reads.map((read) => read.map(({ id }) => id)),
      world.calls.received.map(({ entries }) =>
        entries.map((e) => e.github.nodeId),
      ),
    ]).toEqual([[["IC_1"], ["IC_2"]], [["IC_2"]]]);
  });

  test("logs how many comments came back without text, and nothing else", async () => {
    const world = setUp({
      pull: {
        ok: true,
        value: snapshot([meta("IC_1"), meta("IC_2"), meta("IC_3")]),
      },
      contents: [content("IC_1")],
    });

    await world.receive();

    expect(world.calls.logs).toEqual([
      "Skipped 2 GitHub comment(s) of acme/web#7: their text could not be read or parsed",
      "Received 1 GitHub comment(s) of acme/web#7 into a change request",
    ]);
  });

  test("logs nothing about the text when every comment came back", async () => {
    const world = setUp(received("IC_1"));

    await world.receive();

    expect(world.calls.logs).toEqual([
      "Received 1 GitHub comment(s) of acme/web#7 into a change request",
    ]);
  });

  test("does not call a deleted comment a failed round", async () => {
    const world = setUp({
      pull: { ok: true, value: snapshot([meta("IC_1")]) },
      contents: [],
    });

    await world.receive();

    expect(world.calls.logs).toEqual([
      "Skipped 1 GitHub comment(s) of acme/web#7: their text could not be read or parsed",
    ]);
  });
});

describe("a round that cannot read GitHub", () => {
  test("logs a pull request that it cannot read and receives nothing", async () => {
    const world = setUp({ pull: { ok: true, value: null } });

    await world.receive();

    expect(world.calls.logs).toEqual([
      "Skipped the GitHub comments of acme/web#7: the pull request is not readable",
    ]);
  });

  test("logs a failure and receives nothing", async () => {
    const world = setUp({ pull: { ok: false, failure: "gh_network" } });

    await world.receive();

    expect(world.calls.logs).toEqual([
      "Skipped the GitHub comments of acme/web#7: could not read them (gh_network)",
    ]);
  });

  describe("a pull request with more comments than one round reads", () => {
    function overflowing(overrides: Partial<Options> = {}) {
      return setUp({
        pull: {
          ok: true,
          value: snapshot([meta("IC_1")], { truncated: true }),
        },
        contents: [content("IC_1")],
        ...overrides,
      });
    }

    test("reads no text and receives nothing", async () => {
      const world = overflowing();

      await world.receive();

      expect([world.calls.reads, world.calls.received]).toEqual([[], []]);
    });

    test("holds the receipt for the overflow", async () => {
      const world = overflowing();

      await world.receive();

      expect(world.holds.holdOf("item-1")).toBe("overflow");
    });

    test("logs the pause once", async () => {
      const world = overflowing();

      await world.receive();
      await world.receive();

      expect(world.calls.logs).toEqual([
        "Paused the GitHub comments of acme/web#7: there are more comments than one round reads",
      ]);
    });

    test("releases the hold when the next round reads everything", async () => {
      const resumed = setUp(received("IC_1"));
      resumed.holds.set("item-1", "overflow");

      await resumed.receive();

      expect(resumed.holds.holdOf("item-1")).toBeNull();
    });

    test("tells the head before the overflow", async () => {
      const world = overflowing({ pushedSha: "b".repeat(40) });

      await world.receive();

      expect(world.holds.holdOf("item-1")).toBe("head");
    });

    test("does not hold a pull request that is not open", async () => {
      const world = setUp({
        pull: {
          ok: true,
          value: snapshot([], {
            truncated: true,
            pullRequest: {
              id: "PR_1",
              author: ME,
              headSha: HEAD,
              state: "MERGED",
            },
          }),
        },
      });

      await world.receive();

      expect(world.holds.holdOf("item-1")).toBeNull();
    });
  });

  test("logs a failure to read the text and receives nothing", async () => {
    const world = setUp({ ...received("IC_1"), contentsFailure: "gh_timeout" });

    await world.receive();

    expect([world.calls.received, world.calls.logs]).toEqual([
      [],
      [
        "Skipped the GitHub comments of acme/web#7: could not read their text (gh_timeout)",
      ],
    ]);
  });

  test("goes on to the next pull request after a failure that is not a rate limit", async () => {
    const world = setUp({
      items: [item("item-1"), item("item-2")],
      runs: [run("run-2", "item-2", { prNumber: 8 }), run("run-1", "item-1")],
      pull: (_fullName, number) =>
        number === 8
          ? { ok: false, failure: "gh_network" }
          : { ok: true, value: null },
    });

    await world.receive();

    expect(world.calls.pulls).toEqual([
      ["acme/web", 8],
      ["acme/web", 7],
    ]);
  });

  test("stops the round at a rate limit", async () => {
    const world = setUp({
      items: [item("item-1"), item("item-2")],
      runs: [run("run-2", "item-2", { prNumber: 8 }), run("run-1", "item-1")],
      pull: { ok: false, failure: "gh_rate_limited" },
    });

    await world.receive();

    expect(world.calls.pulls).toEqual([["acme/web", 8]]);
  });

  test("does not ask GitHub again until the backoff is over", async () => {
    const world = setUp({ pull: { ok: false, failure: "gh_rate_limited" } });
    await world.receive();

    world.state.now = new Date(NOW.getTime() + RATE_LIMIT_BACKOFF_MS - 1);
    await world.receive();

    expect(world.calls.pulls).toHaveLength(1);
  });

  test("records the time when the backoff is over", async () => {
    const world = setUp({ pull: { ok: false, failure: "gh_rate_limited" } });

    await world.receive();

    expect(world.backoff.untilMs()).toBe(NOW.getTime() + RATE_LIMIT_BACKOFF_MS);
  });

  test("records no backoff while GitHub answers", async () => {
    const world = setUp({ pull: { ok: true, value: null } });

    await world.receive();

    expect(world.backoff.untilMs()).toBe(0);
  });

  test("asks GitHub again once the backoff is over", async () => {
    const world = setUp({ pull: { ok: false, failure: "gh_rate_limited" } });
    await world.receive();

    world.state.now = new Date(NOW.getTime() + RATE_LIMIT_BACKOFF_MS);
    await world.receive();

    expect(world.calls.pulls).toHaveLength(2);
  });

  test("backs off at a rate limit of the second query too", async () => {
    const world = setUp({
      ...received("IC_1"),
      contentsFailure: "gh_rate_limited",
    });
    await world.receive();

    await world.receive();

    expect(world.calls.pulls).toHaveLength(1);
  });
});

describe("which pull requests it reads", () => {
  test("does not read the pull request of a setup item", async () => {
    const world = setUp({
      items: [item("item-1", "in_review", "setup")],
      runs: [run("run-1", "item-1", { workItemKind: "setup" })],
    });

    await world.receive();

    expect(world.calls.pulls).toEqual([]);
  });

  test("does not read a run without a pull request number", async () => {
    const world = setUp({ runs: [run("run-1", "item-1", { prNumber: null })] });

    await world.receive();

    expect(world.calls.pulls).toEqual([]);
  });

  test("does not read an item that is not in review any more", async () => {
    const world = setUp({ items: [item("item-1", "running")] });

    await world.receive();

    expect(world.calls.pulls).toEqual([]);
  });

  test("does not read an item that was deleted", async () => {
    const world = setUp({ items: [] });

    await world.receive();

    expect(world.calls.pulls).toEqual([]);
  });

  test("reads only the latest pull request of an item", async () => {
    const world = setUp({
      runs: [
        run("run-2", "item-1", { prNumber: 9 }),
        run("run-1", "item-1", { prNumber: 7 }),
      ],
    });

    await world.receive();

    expect(world.calls.pulls).toEqual([["acme/web", 9]]);
  });

  test("keeps the hold only for the items that are still in review", async () => {
    const world = setUp({ runs: [] });
    world.holds.set("item-gone", "head");

    await world.receive();

    expect(world.holds.holdOf("item-gone")).toBeNull();
  });

  test("does not read the pull request of a queued request for another pull request", async () => {
    const world = setUp({
      queued: request("req-0", [entry("e-0")], { originRunId: "run-old" }),
    });

    await world.receive();

    expect(world.calls.pulls).toEqual([]);
  });
});

describe("the limit of the runs that the comments start", () => {
  test("does not ask GitHub after three runs in a row that no person asked for", async () => {
    const world = setUp({ ...received("IC_1"), started: AUTOMATED });

    await world.receive();

    expect(world.calls.pulls).toEqual([]);
  });

  test.each([
    ["two", AUTOMATED.slice(1), 2, 0],
    ["three", AUTOMATED, 4, 1],
  ])(
    "after %s such runs, follows the limit of the settings",
    async (_name, started, automatedRevisionLimit, asked) => {
      const world = setUp({
        ...received("IC_1"),
        started,
        automatedRevisionLimit,
      });

      await world.receive();

      expect(world.calls.received).toHaveLength(asked);
    },
  );

  test("still reads after two such runs", async () => {
    const world = setUp({
      ...received("IC_1"),
      started: AUTOMATED.slice(1),
    });

    await world.receive();

    expect(world.calls.received).toHaveLength(1);
  });

  test("reads again when a person asked in the latest run", async () => {
    const world = setUp({
      ...received("IC_1"),
      started: [
        request("req-4", [entry("typed"), githubEntry("g4")], {
          runId: "run-r4",
        }),
        ...AUTOMATED,
      ],
    });

    await world.receive();

    expect(world.calls.received).toHaveLength(1);
  });

  test("counts only the runs after the last request of a person", async () => {
    const world = setUp({
      ...received("IC_1"),
      started: [
        ...AUTOMATED.slice(0, 2),
        request("req-0", [entry("typed")], { runId: "run-r0" }),
        ...AUTOMATED,
      ],
    });

    await world.receive();

    expect(world.calls.received).toHaveLength(1);
  });

  test("does not count the runs of the pull request that came before", async () => {
    const world = setUp({
      ...received("IC_1"),
      started: AUTOMATED.map((started) => ({
        ...started,
        originRunId: "run-old",
      })),
    });

    await world.receive();

    expect(world.calls.received).toHaveLength(1);
  });

  test("reads while a queued request holds what a person typed", async () => {
    const world = setUp({
      ...received("IC_1"),
      started: AUTOMATED,
      queued: request("req-5", [entry("typed")]),
      outcome: { kind: "appended", nodeIds: ["IC_1"] },
    });

    await world.receive();

    expect(world.calls.received).toHaveLength(1);
  });

  test("does not read while a queued request holds only comments", async () => {
    const world = setUp({
      ...received("IC_1"),
      started: AUTOMATED,
      queued: request("req-5", [githubEntry("g5")]),
    });

    await world.receive();

    expect(world.calls.pulls).toEqual([]);
  });

  test("is not a head hold", async () => {
    const world = setUp({ started: AUTOMATED });
    world.holds.set("item-1", "head");

    await world.receive();

    expect(world.holds.holdOf("item-1")).toBeNull();
  });
});

describe("the entries of a request", () => {
  test("reads no more than the room that the queued request has", async () => {
    const world = setUp({
      pull: {
        ok: true,
        value: snapshot([meta("IC_1"), meta("IC_2"), meta("IC_3")]),
      },
      contents: [content("IC_1"), content("IC_2"), content("IC_3")],
      queued: request(
        "req-0",
        Array.from({ length: REQUEST_ENTRIES_MAX - 2 }, (_, index) =>
          entry(`e-${index}`),
        ),
      ),
    });

    await world.receive();

    expect(world.calls.reads[0]?.map((comment) => comment.id)).toEqual([
      "IC_1",
      "IC_2",
    ]);
  });

  test("reads nothing while the queued request is full", async () => {
    const world = setUp({
      ...received("IC_1"),
      queued: request(
        "req-0",
        Array.from({ length: REQUEST_ENTRIES_MAX }, (_, index) =>
          entry(`e-${index}`),
        ),
      ),
    });

    await world.receive();

    expect(world.calls.reads).toEqual([]);
  });

  test("reads at most the cap of a new request and leaves the rest for the next round", async () => {
    const ids = Array.from(
      { length: REQUEST_ENTRIES_MAX + 5 },
      (_, index) => `IC_${String(index).padStart(3, "0")}`,
    );
    const world = setUp(received(...ids));

    await world.receive();

    expect(world.calls.reads[0]).toHaveLength(REQUEST_ENTRIES_MAX);
  });

  test("passes the cap to the store", async () => {
    const world = setUp(received("IC_1"));

    await world.receive();

    expect(world.calls.received[0]?.maxEntries).toBe(REQUEST_ENTRIES_MAX);
  });
});

describe("carrying over the comments of a run that did not finish", () => {
  const failedRequest = request(
    "req-prev",
    [
      entry("typed"),
      githubEntry("g-open"),
      githubEntry("g-done", {
        reply: { kind: "fix", body: "Done.", repliedAt: NOW },
      }),
    ],
    { runId: "run-r1" },
  );

  function failedRun(result: Run["result"]): Run {
    return run("run-r1", "item-1", { result, originRunId: "run-1" });
  }

  test("copies the comments, with or without a reply, to the front of a new request", async () => {
    const world = setUp({
      ...received("IC_1"),
      started: [failedRequest],
      findRun: () => failedRun("failed"),
    });

    await world.receive();

    expect(world.calls.received[0]?.carried).toMatchObject([
      {
        kind: "issue_comment",
        body: "Body of g-open",
        github: { nodeId: "IC_g-open" },
      },
      {
        kind: "issue_comment",
        body: "Body of g-done",
        github: { nodeId: "IC_g-done" },
      },
    ]);
  });

  test("gives the copies no reply", async () => {
    const world = setUp({
      ...received("IC_1"),
      started: [failedRequest],
      findRun: () => failedRun("failed"),
    });

    await world.receive();

    expect(world.calls.received[0]?.carried[1]).not.toHaveProperty("reply");
  });

  test("copies the comments of a run that was canceled", async () => {
    const world = setUp({
      ...received("IC_1"),
      started: [failedRequest],
      findRun: () => failedRun("canceled"),
    });

    await world.receive();

    expect(world.calls.received[0]?.carried).toHaveLength(2);
  });

  test("copies nothing after a request that was withdrawn after the run failed", async () => {
    const world = setUp({
      ...received("IC_1"),
      started: [
        request("req-withdrawn", [githubEntry("g-w")], {
          requestedAt: new Date(T0.getTime() + 1000),
          withdrawnAt: NOW,
        }),
        failedRequest,
      ],
      findRun: () => failedRun("failed"),
    });

    await world.receive();

    expect(world.calls.received[0]?.carried).toEqual([]);
  });

  test("gives a copy a new ID", async () => {
    const world = setUp({
      ...received("IC_1"),
      started: [failedRequest],
      findRun: () => failedRun("failed"),
    });

    await world.receive();

    expect(world.calls.received[0]?.carried[0]?.id).not.toBe("g-open");
  });

  test("copies nothing after a run that succeeded", async () => {
    const world = setUp({
      ...received("IC_1"),
      started: [failedRequest],
      findRun: () => failedRun("succeeded"),
    });

    await world.receive();

    expect(world.calls.received[0]?.carried).toEqual([]);
  });

  test("copies nothing when the run cannot be found", async () => {
    const world = setUp({ ...received("IC_1"), started: [failedRequest] });

    await world.receive();

    expect(world.calls.received[0]?.carried).toEqual([]);
  });

  test("copies nothing when no request started a run", async () => {
    const world = setUp(received("IC_1"));

    await world.receive();

    expect(world.calls.received[0]?.carried).toEqual([]);
  });

  // 落ちた CI の修正だけの依頼は、並べるときに何も持ち越さない。足すコメントと一緒に持ち越す。
  test("copies the comments into a queued request that holds only a fix of the failed CI", async () => {
    const world = setUp({
      ...received("IC_1"),
      queued: request("req-0", [{ ...entry("e-0"), kind: "auto_ci" }]),
      started: [failedRequest],
      findRun: () => failedRun("failed"),
      outcome: { kind: "appended", nodeIds: ["IC_1"] },
    });

    await world.receive();

    expect(world.calls.received[0]?.carried).toHaveLength(2);
  });

  // 並べた後に足すコメントは、衝突の解消の依頼には持ち越さない。CI の修正の依頼とは違う。
  test("copies nothing into a queued request that holds only a conflict resolution of the factory", async () => {
    const world = setUp({
      ...received("IC_1"),
      queued: request("req-0", [{ ...entry("e-0"), kind: "auto_conflict" }]),
      started: [failedRequest],
      findRun: () => failedRun("failed"),
      outcome: { kind: "appended", nodeIds: ["IC_1"] },
    });

    await world.receive();

    expect(world.calls.received[0]?.carried).toEqual([]);
  });

  test("copies nothing into a queued request", async () => {
    const world = setUp({
      ...received("IC_1"),
      queued: request("req-0", [entry("e-0")]),
      started: [failedRequest],
      findRun: () => failedRun("failed"),
      outcome: { kind: "appended", nodeIds: ["IC_1"] },
    });

    await world.receive();

    expect(world.calls.received[0]?.carried).toEqual([]);
  });
});

describe("a state that changes while it reads", () => {
  test("receives nothing when the runs that the comments started reached the limit meanwhile", async () => {
    const world = setUp({
      ...received("IC_1"),
      started: AUTOMATED.slice(0, 2),
      duringRead: () => {
        world.state.started = AUTOMATED;
      },
    });

    await world.receive();

    expect(world.calls.received).toEqual([]);
  });

  test("records nothing as skipped when the limit was reached meanwhile", async () => {
    const world = setUp({
      pull: {
        ok: true,
        value: snapshot([meta("IC_1", { createdAt: WRITTEN_AT })]),
      },
      contents: [content("IC_1", { body: "" })],
      started: AUTOMATED.slice(0, 2),
      duringRead: () => {
        world.state.started = AUTOMATED;
      },
    });

    await world.receive();

    expect(world.calls.skipped).toEqual([]);
  });

  test("receives nothing when the head is not the pushed commit any more", async () => {
    const world = setUp({
      ...received("IC_1"),
      duringRead: () => {
        world.state.pushedSha = "b".repeat(40);
      },
    });

    await world.receive();

    expect(world.calls.received).toEqual([]);
  });

  test("receives nothing when the factory has no record of the push any more", async () => {
    const world = setUp({
      ...received("IC_1"),
      duringRead: () => {
        world.state.pushedSha = null;
      },
    });

    await world.receive();

    expect(world.calls.received).toEqual([]);
  });

  test("receives the comments when nothing changed", async () => {
    const world = setUp({
      ...received("IC_1"),
      started: AUTOMATED.slice(0, 2),
    });

    await world.receive();

    expect(world.calls.received).toHaveLength(1);
  });
});

describe("the edit and the fold that the text read shows", () => {
  function withContent(overrides: Partial<GithubCommentContent>) {
    return setUp({
      pull: { ok: true, value: snapshot([meta("IC_1")]) },
      contents: [content("IC_1", overrides)],
    });
  }

  test.each([
    ["another user", OTHER_USER],
    ["a non-user", { kind: "other" }],
  ] as const)(
    "does not receive a body that %s edited after the marks were read",
    async (_case, editor) => {
      const world = withContent({ editor });

      await world.receive();

      expect(world.calls.received).toEqual([]);
    },
  );

  test("does not receive a body that was minimized after the marks were read", async () => {
    const world = withContent({ isMinimized: true });

    await world.receive();

    expect(world.calls.received).toEqual([]);
  });

  test("does not record such a comment as skipped", async () => {
    const world = withContent({ editor: OTHER_USER, body: "" });

    await world.receive();

    expect(world.calls.skipped).toEqual([]);
  });

  test("receives a body that the viewer edited", async () => {
    const world = withContent({ editor: ME });

    await world.receive();

    expect(world.calls.received).toHaveLength(1);
  });

  test("does not read a comment that has an edit time but no known editor", async () => {
    const world = setUp({
      pull: {
        ok: true,
        value: snapshot([meta("IC_1", { lastEditedAt: WRITTEN_AT })]),
      },
      contents: [content("IC_1")],
    });

    await world.receive();

    expect(world.calls.reads).toEqual([]);
  });

  test("reads a comment that the viewer edited", async () => {
    const world = setUp({
      pull: {
        ok: true,
        value: snapshot([
          meta("IC_1", { lastEditedAt: WRITTEN_AT, editor: ME }),
        ]),
      },
      contents: [content("IC_1", { editor: ME })],
    });

    await world.receive();

    expect(world.calls.reads[0]?.map((comment) => comment.id)).toEqual([
      "IC_1",
    ]);
  });
});

describe("a request that starts while it reads", () => {
  test("hands the comments to the store after the wait, and not before", async () => {
    const order: string[] = [];
    const world = setUp({
      ...received("IC_1"),
      duringRead: () => order.push("read"),
    });

    await world.receive();
    order.push(`received ${world.calls.received.length}`);

    expect(order).toEqual(["read", "received 1"]);
  });

  test("reads the queued request again after the wait", async () => {
    const world = setUp({
      ...received("IC_1"),
      queued: request("req-0", [entry("e-0")]),
      duringRead: () => {
        // 待っている間に、並んでいた依頼が実行を始めた。
        world.state.queued = undefined;
      },
      started: [
        request("req-prev", [githubEntry("g-open")], { runId: "run-r1" }),
      ],
      findRun: () => run("run-r1", "item-1", { result: "failed" }),
    });

    await world.receive();

    expect(world.calls.received[0]?.carried).toHaveLength(1);
  });
});
