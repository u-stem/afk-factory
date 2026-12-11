import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type {
  PullRequestReviewRecord,
  PullRequestReviewStore,
} from "@/server/application/ports/pull-request-review-store";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import { createSqlitePullRequestIntakeStore } from "@/server/infrastructure/db/sqlite-pull-request-intake-store";
import { createSqlitePullRequestReviewStore } from "@/server/infrastructure/db/sqlite-pull-request-review-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { stringifyReviewReport } from "@/server/infrastructure/review-report";

const NOW = new Date("2026-12-09T13:00:00.000Z");
const HEAD = "a".repeat(40);
const CONFIG = "b".repeat(40);

let db: AppDatabase;
let store: PullRequestReviewStore;

beforeEach(() => {
  db = openDatabase(":memory:");
  store = createSqlitePullRequestReviewStore(db);
  createSqlitePullRequestIntakeStore(db).addItem({
    item: {
      id: "item-1",
      title: "acme/blog#7 のレビュー",
      kind: "review",
      description: "",
      productId: null,
      repository: null,
      source: "github_pull_request",
      status: "todo",
      createdAt: NOW,
      updatedAt: NOW,
    },
    pullRequest: {
      id: "PR_1",
      repository: "acme/blog",
      repositoryId: "R_1",
      number: 7,
      url: "https://github.com/acme/blog/pull/7",
    },
    triggeredAt: NOW,
    headSha: "a".repeat(40),
    at: NOW,
  });
  for (const id of ["run-1", "run-2", "run-3"]) {
    createSqliteRunRepository(db).add({
      id,
      workItemId: "item-1",
      attempt: 1,
      repository: "acme/blog",
      branch: "chore/afk-1",
      startedAt: NOW,
      extensionRepository: null,
      extensionSha: null,
    });
  }
});

afterEach(() => {
  db.$client.close();
});

function review(
  overrides: Partial<
    Omit<PullRequestReviewRecord, "executed" | "stopReason" | "reads">
  > = {},
) {
  return {
    id: "review-1",
    pullRequestId: "PR_1",
    runId: "run-1",
    headSha: HEAD,
    viewerLogin: "me",
    configSha: CONFIG,
    mode: "read_only",
    trigger: "label",
    draftPolicy: "others",
    createdAt: NOW,
    ...overrides,
  } satisfies Omit<
    PullRequestReviewRecord,
    "executed" | "stopReason" | "reads"
  >;
}

describe("record", () => {
  test("keeps what the run reviewed, and that the code was not run yet", () => {
    store.record(review());

    expect(store.findByRunId("run-1")).toEqual({
      ...review(),
      executed: false,
      stopReason: null,
      reads: {
        started: 0,
        audited: 0,
        reads: 0,
        matched: 0,
        outside: 0,
        unconfirmed: 0,
        unknown: 0,
      },
    });
  });

  test("writes the record of a run again with new values when the preparation starts over", () => {
    store.record(review());

    store.record(review({ id: "review-2", headSha: "c".repeat(40) }));

    expect(
      db.values(sql`SELECT id, head_sha FROM pull_request_reviews`),
    ).toEqual([["review-1", "c".repeat(40)]]);
  });

  test("forgets that the code was run when the preparation starts over", () => {
    store.record(review({ mode: "executing" }));
    store.settle("run-1", { executed: true, stopReason: null });

    store.record(review({ mode: "executing" }));

    expect(store.findByRunId("run-1")).toMatchObject({
      executed: false,
      stopReason: null,
    });
  });

  test("keeps what the agent read when the preparation starts over", () => {
    store.record(review());
    store.beginReads("run-1");
    store.endReads("run-1", {
      reads: 4,
      matched: 4,
      outside: 1,
      unconfirmed: 0,
      unknown: 0,
    });

    store.record(review({ headSha: "c".repeat(40) }));

    expect(store.findByRunId("run-1")?.reads).toEqual({
      started: 1,
      audited: 1,
      reads: 4,
      matched: 4,
      outside: 1,
      unconfirmed: 0,
      unknown: 0,
    });
  });

  test("keeps one record for each run", () => {
    store.record(review());
    store.record(review({ id: "review-2", runId: "run-2" }));

    expect(db.values(sql`SELECT count(*) FROM pull_request_reviews`)).toEqual([
      [2],
    ]);
  });
});

describe("findByRunId", () => {
  test("returns undefined for a run without a record", () => {
    expect(store.findByRunId("run-2")).toBeUndefined();
  });

  test("throws for a record whose mode is not known", () => {
    store.record(review());
    db.run(sql`UPDATE pull_request_reviews SET mode = 'odd'`);

    expect(() => store.findByRunId("run-1")).toThrow(
      "Invalid pull request review row review-1: mode invalid_value",
    );
  });

  test("throws for a record whose trigger is not known", () => {
    store.record(review());
    db.run(sql`UPDATE pull_request_reviews SET trigger = 'odd'`);

    expect(() => store.findByRunId("run-1")).toThrow(
      "Invalid pull request review row review-1: trigger invalid_value",
    );
  });

  test("throws for a record whose draft policy is not known", () => {
    store.record(review());
    db.run(sql`UPDATE pull_request_reviews SET draft_policy = 'odd'`);

    expect(() => store.findByRunId("run-1")).toThrow(
      "Invalid pull request review row review-1: draft_policy invalid_value",
    );
  });

  test("keeps the draft policy of the preparation", () => {
    store.record({ ...review(), draftPolicy: "all" });

    expect(store.findByRunId("run-1")?.draftPolicy).toBe("all");
  });
});

describe("settle", () => {
  test("writes that the code was run", () => {
    store.record(review({ mode: "executing" }));

    store.settle("run-1", { executed: true, stopReason: null });

    expect(store.findByRunId("run-1")).toMatchObject({
      executed: true,
      stopReason: null,
    });
  });

  test("writes why the code was not run", () => {
    store.record(review({ mode: "executing" }));

    store.settle("run-1", { executed: false, stopReason: "Not safe" });

    expect(store.findByRunId("run-1")).toMatchObject({
      executed: false,
      stopReason: "Not safe",
    });
  });

  test("leaves the other runs as they were", () => {
    store.record(review({ mode: "executing" }));
    store.record(review({ id: "review-2", runId: "run-2" }));

    store.settle("run-1", { executed: true, stopReason: null });

    expect(store.findByRunId("run-2")?.executed).toBe(false);
  });
});

describe("beginReads and endReads", () => {
  test("count the reads that the agent made across the starts", () => {
    store.record(review());

    store.beginReads("run-1");
    store.endReads("run-1", {
      reads: 3,
      matched: 3,
      outside: 0,
      unconfirmed: 0,
      unknown: 0,
    });
    store.beginReads("run-1");
    store.endReads("run-1", {
      reads: 2,
      matched: 1,
      outside: 1,
      unconfirmed: 2,
      unknown: 3,
    });

    expect(store.findByRunId("run-1")?.reads).toEqual({
      started: 2,
      audited: 2,
      reads: 5,
      matched: 4,
      outside: 1,
      unconfirmed: 2,
      unknown: 3,
    });
  });

  test("leave a start without an audit when the audit never arrives", () => {
    store.record(review());

    store.beginReads("run-1");
    store.endReads("run-1", undefined);

    expect(store.findByRunId("run-1")?.reads).toEqual({
      started: 1,
      audited: 0,
      reads: 0,
      matched: 0,
      outside: 0,
      unconfirmed: 0,
      unknown: 0,
    });
  });

  test("leave the other runs as they were", () => {
    store.record(review());
    store.record(review({ id: "review-2", runId: "run-2" }));

    store.beginReads("run-1");
    store.endReads("run-1", {
      reads: 3,
      matched: 3,
      outside: 0,
      unconfirmed: 0,
      unknown: 0,
    });

    expect(store.findByRunId("run-2")?.reads.started).toBe(0);
  });
});

const EARLIER = new Date("2026-12-09T12:00:00.000Z");
const REPLY_AT = new Date("2026-12-09T13:30:00.000Z");

function report(summary: string): ReviewReport {
  return {
    outcome: "reviewed",
    stopReason: null,
    summary,
    findings: [],
    unverified: [],
    headSha: HEAD,
    mode: "read_only",
    executed: false,
    unstructured: false,
    truncated: false,
  };
}

// 返信の行を、直に書く。
function addReply(
  id: string,
  overrides: {
    disposition?: string;
    reviewId?: string | null;
    body?: string | null;
    createdAt?: Date;
    isViewer?: boolean;
    pullRequestId?: string;
  } = {},
) {
  db.run(
    sql`INSERT INTO pull_request_review_replies (github_node_id, pull_request_id, review_comment_id, disposition, reason, review_id, author_login, author_is_viewer, body, path, line, created_at, seen_at) VALUES (${id}, ${overrides.pullRequestId ?? "PR_1"}, 'comment-1', ${overrides.disposition ?? "counted"}, NULL, ${overrides.reviewId ?? null}, 'bob', ${overrides.isViewer === true ? 1 : 0}, ${overrides.body === undefined ? `Body of ${id}` : overrides.body}, 'src/a.ts', 12, ${(overrides.createdAt ?? REPLY_AT).getTime()}, ${NOW.getTime()})`,
  );
}

function waiting(trigger: string | null) {
  db.run(sql`UPDATE github_pull_requests SET rereview_trigger = ${trigger}`);
}

describe("record of a re-review", () => {
  test("clears the waiting request of a re-review", () => {
    waiting("reply");

    store.record(review({ trigger: "reply" }));

    expect(
      db.values(sql`SELECT rereview_trigger FROM github_pull_requests`),
    ).toEqual([[null]]);
  });

  test("ties the replies that were counted and not tied to the record of a reply", () => {
    addReply("reply-1");
    addReply("reply-2");

    store.record(review({ trigger: "reply" }));

    expect(
      db.values(
        sql`SELECT github_node_id, review_id FROM pull_request_review_replies ORDER BY github_node_id`,
      ),
    ).toEqual([
      ["reply-1", "review-1"],
      ["reply-2", "review-1"],
    ]);
  });

  test("leaves the replies that were not counted", () => {
    addReply("reply-1", { disposition: "ignored", body: null });

    store.record(review({ trigger: "reply" }));

    expect(
      db.values(sql`SELECT review_id FROM pull_request_review_replies`),
    ).toEqual([[null]]);
  });

  test("does not tie a reply to the record of a re-review by the label, and forgets it", () => {
    addReply("reply-1");

    store.record(review({ trigger: "relabel" }));

    expect(
      db.values(sql`SELECT github_node_id FROM pull_request_review_replies`),
    ).toEqual([]);
  });

  test("leaves the replies that are tied to another record when the label starts the review", () => {
    store.record(review({ id: "review-2", runId: "run-2", trigger: "reply" }));
    addReply("reply-1", { reviewId: "review-2" });

    store.record(review({ trigger: "relabel" }));

    expect(
      db.values(sql`SELECT disposition FROM pull_request_review_replies`),
    ).toEqual([["counted"]]);
  });

  test("ties a reply that arrived before the preparation starts over to the same record", () => {
    addReply("reply-1");
    store.record(review({ trigger: "reply" }));
    addReply("reply-2");

    store.record(review({ id: "review-9", trigger: "reply" }));

    expect(
      db.values(
        sql`SELECT github_node_id, review_id FROM pull_request_review_replies ORDER BY github_node_id`,
      ),
    ).toEqual([
      ["reply-1", "review-1"],
      ["reply-2", "review-1"],
    ]);
  });

  test("keeps the trigger that the record was written with", () => {
    store.record(review({ trigger: "relabel" }));

    expect(store.findByRunId("run-1")?.trigger).toBe("relabel");
  });
});

describe("record and a re-label that was kept", () => {
  // `run-1`(開始は `NOW`)より前か後に、実行の間に受けた付け直しを残す。
  function keep(at: Date, headSha: string | null = "c".repeat(40)) {
    db.run(
      sql`UPDATE github_pull_requests SET relabel_pending_at = ${at.getTime()}, relabel_head_sha = ${headSha}`,
    );
  }

  function pending() {
    return db.values(
      sql`SELECT head_sha_at_label, relabel_pending_at, relabel_head_sha FROM github_pull_requests`,
    );
  }

  test("takes the head of a re-label that came before the run started, and forgets it", () => {
    keep(new Date(NOW.getTime() - 1000));

    store.record(review());

    expect(pending()).toEqual([["c".repeat(40), null, null]]);
  });

  test("takes no head when the re-label could not give consent", () => {
    keep(new Date(NOW.getTime() - 1000), null);

    store.record(review());

    expect(pending()).toEqual([[null, null, null]]);
  });

  test("keeps a re-label that came after the run started", () => {
    keep(new Date(NOW.getTime() + 1000));

    store.record(review());

    expect(pending()).toEqual([[HEAD, NOW.getTime() + 1000, "c".repeat(40)]]);
  });

  test("changes nothing when no re-label was kept", () => {
    store.record(review());

    expect(pending()).toEqual([[HEAD, null, null]]);
  });
});

describe("findRereview", () => {
  test("says the label and no replies for a run with nothing waiting", () => {
    expect(store.findRereview("run-1", "PR_1")).toEqual({
      trigger: "label",
      replies: [],
      previous: null,
    });
  });

  test("says the trigger that is waiting for a run with no record", () => {
    waiting("relabel");

    expect(store.findRereview("run-1", "PR_1").trigger).toBe("relabel");
  });

  test("returns the replies that are not tied yet for a waiting reply", () => {
    waiting("reply");
    addReply("reply-1", { isViewer: true });

    expect(store.findRereview("run-1", "PR_1").replies).toEqual([
      {
        id: "reply-1",
        reviewCommentId: "comment-1",
        authorLogin: "bob",
        authorIsViewer: true,
        body: "Body of reply-1",
        path: "src/a.ts",
        line: 12,
        createdAt: REPLY_AT,
      },
    ]);
  });

  test("returns the replies from the oldest", () => {
    waiting("reply");
    addReply("reply-b", { createdAt: new Date(REPLY_AT.getTime() + 1000) });
    addReply("reply-a");

    expect(
      store.findRereview("run-1", "PR_1").replies.map((reply) => reply.id),
    ).toEqual(["reply-a", "reply-b"]);
  });

  test("leaves out the replies that were not counted and the replies that are tied", () => {
    store.record(review({ id: "review-2", runId: "run-2" }));
    waiting("reply");
    addReply("reply-1", { disposition: "ignored", body: null });
    addReply("reply-2", { reviewId: "review-2" });
    addReply("reply-3");

    expect(
      store.findRereview("run-1", "PR_1").replies.map((reply) => reply.id),
    ).toEqual(["reply-3"]);
  });

  test("returns no replies for a re-review by the label", () => {
    waiting("relabel");
    addReply("reply-1");

    expect(store.findRereview("run-1", "PR_1").replies).toEqual([]);
  });

  test("returns the trigger and the replies of the record for a run that has one", () => {
    store.record(review({ trigger: "reply" }));
    addReply("reply-1", { reviewId: "review-1" });
    addReply("reply-2");

    expect(store.findRereview("run-1", "PR_1")).toMatchObject({
      trigger: "reply",
      replies: [{ id: "reply-1" }],
    });
  });

  test("throws for a counted reply that has no text", () => {
    waiting("reply");
    addReply("reply-1", { body: null });

    expect(() => store.findRereview("run-1", "PR_1")).toThrow(
      "Invalid pull request review reply row reply-1: body invalid_value",
    );
  });

  test("throws for a waiting request that is not a trigger", () => {
    waiting("odd");

    expect(() => store.findRereview("run-1", "PR_1")).toThrow(
      "Invalid pull request review row run-1: trigger invalid_value",
    );
  });

  test("returns the newest earlier review that has a report as the previous one", () => {
    store.record(review({ createdAt: EARLIER }));
    db.run(
      sql`UPDATE runs SET review_report = ${stringifyReviewReport(report("First"))} WHERE id = 'run-1'`,
    );

    expect(store.findRereview("run-2", "PR_1").previous).toEqual({
      headSha: HEAD,
      report: report("First"),
      trusted: false,
    });
  });

  test("looks only before the record of the run", () => {
    store.record(review({ createdAt: EARLIER }));
    store.record(review({ id: "review-2", runId: "run-2", createdAt: NOW }));
    db.run(
      sql`UPDATE runs SET review_report = ${stringifyReviewReport(report("First"))} WHERE id = 'run-1'`,
    );
    db.run(
      sql`UPDATE runs SET review_report = ${stringifyReviewReport(report("Second"))} WHERE id = 'run-2'`,
    );

    expect([
      store.findRereview("run-1", "PR_1").previous,
      store.findRereview("run-2", "PR_1").previous?.report.summary,
    ]).toEqual([null, "First"]);
  });

  test("skips a report that cannot be read", () => {
    store.record(review({ createdAt: EARLIER }));
    store.record(review({ id: "review-2", runId: "run-2", createdAt: NOW }));
    db.run(sql`UPDATE runs SET review_report = '{' WHERE id = 'run-2'`);
    db.run(
      sql`UPDATE runs SET review_report = ${stringifyReviewReport(report("First"))} WHERE id = 'run-1'`,
    );

    expect(store.findRereview("run-3", "PR_1").previous?.report.summary).toBe(
      "First",
    );
  });

  test("returns no previous review when no report can be read", () => {
    store.record(review({ createdAt: EARLIER }));
    db.run(sql`UPDATE runs SET review_report = '{' WHERE id = 'run-1'`);

    expect(store.findRereview("run-2", "PR_1").previous).toBeNull();
  });
});

// 実行 `run-2`(同じ項目の2回目)の再レビューを、失敗した実行 `run-1` の続きとして始める。
function failedReview(trigger: "reply" | "relabel", createdAt = EARLIER) {
  store.record(review({ trigger, createdAt }));
}

describe("findRereview of a run that retries a failed re-review", () => {
  test("takes the trigger of the failed run", () => {
    failedReview("relabel");

    expect(store.findRereview("run-2", "PR_1").trigger).toBe("relabel");
  });

  test("takes the replies that were tied to the failed run", () => {
    failedReview("reply");
    addReply("reply-1", { reviewId: "review-1" });

    expect(
      store.findRereview("run-2", "PR_1").replies.map((reply) => reply.id),
    ).toEqual(["reply-1"]);
  });

  test("takes the replies that arrived after the failed run, too", () => {
    failedReview("reply");
    addReply("reply-1", { reviewId: "review-1" });
    addReply("reply-2");

    expect(
      store.findRereview("run-2", "PR_1").replies.map((reply) => reply.id),
    ).toEqual(["reply-1", "reply-2"]);
  });

  test("prefers a waiting request over the failed run", () => {
    failedReview("reply");
    waiting("relabel");

    expect(store.findRereview("run-2", "PR_1").trigger).toBe("relabel");
  });

  test("does not take the trigger of a run that has a report", () => {
    failedReview("reply");
    db.run(
      sql`UPDATE runs SET review_report = ${stringifyReviewReport(report("First"))} WHERE id = 'run-1'`,
    );

    expect(store.findRereview("run-2", "PR_1").trigger).toBe("label");
  });

  test("looks only at the latest run that has a record", () => {
    failedReview("reply");
    store.record(
      review({
        id: "review-2",
        runId: "run-3",
        trigger: "label",
        createdAt: new Date(EARLIER.getTime() + 1000),
      }),
    );
    db.run(
      sql`UPDATE runs SET review_report = ${stringifyReviewReport(report("Second"))} WHERE id = 'run-3'`,
    );

    expect(store.findRereview("run-2", "PR_1").trigger).toBe("label");
  });

  test("ties the replies of the failed run to the record of the retry", () => {
    failedReview("reply");
    addReply("reply-1", { reviewId: "review-1" });
    addReply("reply-2");

    store.record(review({ id: "review-2", runId: "run-2", trigger: "reply" }));

    expect(
      db.values(
        sql`SELECT github_node_id, review_id FROM pull_request_review_replies ORDER BY github_node_id`,
      ),
    ).toEqual([
      ["reply-1", "review-2"],
      ["reply-2", "review-2"],
    ]);
  });
});

describe("findRereview and whether the previous review can be trusted", () => {
  function reported(
    id: string,
    runId: string,
    options: {
      readonly mode?: "executing" | "read_only";
      readonly trigger?: "label" | "reply" | "relabel";
      readonly at: number;
    },
  ) {
    store.record(
      review({
        id,
        runId,
        mode: options.mode ?? "executing",
        trigger: options.trigger ?? "label",
        createdAt: new Date(EARLIER.getTime() + options.at),
      }),
    );
    db.run(
      sql`UPDATE runs SET review_report = ${stringifyReviewReport(report(id))} WHERE id = ${runId}`,
    );
  }

  test("trusts a previous review that ran code and read nothing from other people", () => {
    reported("review-1", "run-1", { at: 0 });

    expect(store.findRereview("run-2", "PR_1").previous?.trusted).toBe(true);
  });

  test("does not trust a previous review that did not run code", () => {
    reported("review-1", "run-1", { mode: "read_only", at: 0 });

    expect(store.findRereview("run-2", "PR_1").previous?.trusted).toBe(false);
  });

  test("does not trust a previous review that was started by a reply of another person", () => {
    reported("review-1", "run-1", { at: 0 });
    reported("review-2", "run-2", { trigger: "reply", at: 1000 });
    addReply("reply-1", { reviewId: "review-2", isViewer: false });

    expect(store.findRereview("run-3", "PR_1").previous?.trusted).toBe(false);
  });

  test("trusts a previous review that was started by a reply of the user", () => {
    reported("review-1", "run-1", { at: 0 });
    reported("review-2", "run-2", { trigger: "reply", at: 1000 });
    addReply("reply-1", { reviewId: "review-2", isViewer: true });

    expect(store.findRereview("run-3", "PR_1").previous?.trusted).toBe(true);
  });

  test("does not trust a review whose chain has a review that did not run code", () => {
    reported("review-1", "run-1", { mode: "read_only", at: 0 });
    reported("review-2", "run-2", { trigger: "relabel", at: 1000 });

    expect(store.findRereview("run-3", "PR_1").previous?.trusted).toBe(false);
  });

  test("does not trust a review whose chain has a reply of another person, even if the reply was before it", () => {
    reported("review-1", "run-1", { at: 0 });
    addReply("reply-1", { reviewId: "review-1", isViewer: false });
    reported("review-2", "run-2", { trigger: "relabel", at: 1000 });

    expect(store.findRereview("run-3", "PR_1").previous?.trusted).toBe(false);
  });

  test("starts a new chain at the last review by the label", () => {
    reported("review-1", "run-1", { mode: "read_only", at: 0 });
    reported("review-2", "run-2", { at: 1000 });

    expect(store.findRereview("run-3", "PR_1").previous?.trusted).toBe(true);
  });

  test("ends a chain that has no review by the label at the oldest review", () => {
    reported("review-1", "run-1", { trigger: "relabel", at: 0 });

    expect(store.findRereview("run-2", "PR_1").previous?.trusted).toBe(true);
  });

  test("looks at the chain up to the previous review, not at the run that failed after it", () => {
    reported("review-1", "run-1", { at: 0 });
    store.record(
      review({
        id: "review-2",
        runId: "run-2",
        mode: "read_only",
        trigger: "relabel",
        createdAt: new Date(EARLIER.getTime() + 1000),
      }),
    );

    expect(store.findRereview("run-3", "PR_1").previous?.trusted).toBe(true);
  });
});
