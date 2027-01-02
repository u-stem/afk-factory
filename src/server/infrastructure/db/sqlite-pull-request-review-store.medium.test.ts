import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type {
  PullRequestReviewRecord,
  PullRequestReviewStore,
} from "@/server/application/ports/pull-request-review-store";
import { fixConsentedHead } from "@/server/domain/finding-fix-rereview";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqlitePullRequestIntakeStore } from "@/server/infrastructure/db/sqlite-pull-request-intake-store";
import { createSqlitePullRequestReviewStore } from "@/server/infrastructure/db/sqlite-pull-request-review-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { stringifyReviewReport } from "@/server/infrastructure/review-report";

const NOW = new Date("2026-12-09T13:00:00.000Z");
const HEAD = "a".repeat(40);
const CONFIG = "b".repeat(40);

let db: AppDatabase;
let store: PullRequestReviewStore;

beforeEach(() => {
  db = openTestDatabase();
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
    Omit<
      PullRequestReviewRecord,
      "executed" | "stopReason" | "reads" | "previous" | "changes" | "diffRead"
    >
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
    allowedMode: overrides.mode ?? "read_only",
    trigger: "label",
    draftPolicy: "others",
    createdAt: NOW,
    ...overrides,
  } satisfies Omit<
    PullRequestReviewRecord,
    "executed" | "stopReason" | "reads" | "previous" | "changes" | "diffRead"
  >;
}

describe("record", () => {
  test("keeps what the run reviewed, and that the code was not run yet", () => {
    store.record(review());

    expect(store.findByRunId("run-1")).toEqual({
      ...review(),
      executed: false,
      stopReason: null,
      previous: null,
      reads: {
        started: 0,
        audited: 0,
        reads: 0,
        matched: 0,
        outside: 0,
        unconfirmed: 0,
        unknown: 0,
      },
      changes: null,
      diffRead: [],
    });
  });

  test("forgets the previous review that was handed over when the preparation starts over", () => {
    store.record(review());
    store.recordPrevious("run-1", { reviewId: "review-0", shown: 3 });

    store.record(review());

    expect(store.findByRunId("run-1")?.previous).toBeNull();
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

  test("keeps the mode of the run apart from the mode that the pull request allows", () => {
    store.record(review({ mode: "read_only", allowedMode: "executing" }));

    expect(store.findByRunId("run-1")).toMatchObject({
      mode: "read_only",
      allowedMode: "executing",
    });
  });

  test.each(["read_only", "executing"] as const)(
    "takes the mode as the allowed one for a record from before the column: %s",
    (mode) => {
      store.record(review({ mode }));
      db.run(sql`UPDATE pull_request_reviews SET allowed_mode = NULL`);

      expect(store.findByRunId("run-1")?.allowedMode).toBe(mode);
    },
  );

  test("throws for a record whose allowed mode is not known", () => {
    store.record(review());
    db.run(sql`UPDATE pull_request_reviews SET allowed_mode = 'odd'`);

    expect(() => store.findByRunId("run-1")).toThrow(
      "Invalid pull request review row review-1: allowed_mode invalid_value",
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

describe("changeMode", () => {
  test("changes only the mode of the run", () => {
    store.record(review({ mode: "executing" }));

    store.changeMode("run-1", "read_only");

    expect(store.findByRunId("run-1")).toMatchObject({
      mode: "read_only",
      allowedMode: "executing",
    });
  });

  test("leaves the record of another run as it is", () => {
    store.record(review({ mode: "executing" }));

    store.changeMode("run-2", "read_only");

    expect(store.findByRunId("run-1")?.mode).toBe("executing");
  });
});

describe("recordPrevious", () => {
  test("keeps the previous review that the prompt showed and how many of its findings", () => {
    store.record(review());

    store.recordPrevious("run-1", { reviewId: "review-0", shown: 3 });

    expect(store.findByRunId("run-1")?.previous).toEqual({
      reviewId: "review-0",
      shown: 3,
    });
  });

  test("keeps a count of zero as a previous review that showed no finding", () => {
    store.record(review());

    store.recordPrevious("run-1", { reviewId: "review-0", shown: 0 });

    expect(store.findByRunId("run-1")?.previous).toEqual({
      reviewId: "review-0",
      shown: 0,
    });
  });

  test("replaces the values together when the prompt is built again", () => {
    store.record(review());
    store.recordPrevious("run-1", { reviewId: "review-0", shown: 3 });

    store.recordPrevious("run-1", { reviewId: "review-9", shown: 1 });

    expect(store.findByRunId("run-1")?.previous).toEqual({
      reviewId: "review-9",
      shown: 1,
    });
  });

  test("clears the values when the prompt shows no previous result", () => {
    store.record(review());
    store.recordPrevious("run-1", { reviewId: "review-0", shown: 3 });

    store.recordPrevious("run-1", null);

    expect(store.findByRunId("run-1")?.previous).toBeNull();
  });

  test("reads a row that has no values as no previous review", () => {
    store.record(review());

    expect(store.findByRunId("run-1")?.previous).toBeNull();
  });

  test("reads a row that has only one of the two values as no previous review", () => {
    store.record(review());
    db.run(
      sql`UPDATE pull_request_reviews SET previous_review_id = 'review-0' WHERE run_id = 'run-1'`,
    );

    expect(store.findByRunId("run-1")?.previous).toBeNull();
  });

  test("leaves the other runs as they were", () => {
    store.record(review());
    store.record(review({ id: "review-2", runId: "run-2" }));

    store.recordPrevious("run-1", { reviewId: "review-0", shown: 3 });

    expect(store.findByRunId("run-2")?.previous).toBeNull();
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

describe("recordChanges and markDiffRead", () => {
  const CHANGES = { base: "f".repeat(40), files: ["a.ts", "b.ts", "c.ts"] };

  test("keeps the range of the changes", () => {
    store.record(review());

    store.recordChanges("run-1", CHANGES);

    expect(store.findByRunId("run-1")?.changes).toEqual(CHANGES);
  });

  test("adds the changed files once each, in the order first read", () => {
    store.record(review());
    store.recordChanges("run-1", CHANGES);

    store.markDiffRead("run-1", ["c.ts", "c.ts"]);
    store.markDiffRead("run-1", ["a.ts", "c.ts"]);

    expect(store.findByRunId("run-1")?.diffRead).toEqual(["c.ts", "a.ts"]);
  });

  test("leaves out a file that the pull request did not change", () => {
    store.record(review());
    store.recordChanges("run-1", CHANGES);

    store.markDiffRead("run-1", ["elsewhere.ts"]);

    expect(store.findByRunId("run-1")?.diffRead).toEqual([]);
  });

  test("adds nothing without the range of the changes", () => {
    store.record(review());

    store.markDiffRead("run-1", ["a.ts"]);

    expect(store.findByRunId("run-1")?.diffRead).toEqual([]);
  });

  test("adds nothing for a run without a record", () => {
    store.markDiffRead("run-1", ["a.ts"]);

    expect(store.findByRunId("run-1")).toBeUndefined();
  });

  test("forgets the range and the read files when the preparation starts over", () => {
    store.record(review());
    store.recordChanges("run-1", CHANGES);
    store.markDiffRead("run-1", ["a.ts"]);

    store.record(review());

    expect([
      store.findByRunId("run-1")?.changes,
      store.findByRunId("run-1")?.diffRead,
    ]).toEqual([null, []]);
  });

  test("writes null when the range could not be decided", () => {
    store.record(review());
    store.recordChanges("run-1", CHANGES);

    store.recordChanges("run-1", null);

    expect(store.findByRunId("run-1")?.changes).toBeNull();
  });

  test.each([
    ["is not JSON", "{"],
    ["has another shape", JSON.stringify({ base: 1, files: [] })],
  ])("reads a range that %s as no range", (_case, text) => {
    store.record(review());
    db.run(sql`UPDATE pull_request_reviews SET changes = ${text}`);

    expect(store.findByRunId("run-1")?.changes).toBeNull();
  });

  test("reads read files of another shape as none", () => {
    store.record(review());
    db.run(sql`UPDATE pull_request_reviews SET diff_read_files = '{"a":1}'`);

    expect(store.findByRunId("run-1")?.diffRead).toEqual([]);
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
    checked: [],
    ciFailed: false,
    aspects: null,
    headSha: HEAD,
    mode: "read_only",
    executed: false,
    ranPrCode: null,
    previous: null,
    unstructured: false,
    truncated: false,
  };
}

// 作業のフォルダの中だけを読んだと言える、読んだ場所の確かめ。
const CONFINED = {
  reads: 3,
  matched: 3,
  outside: 0,
  unconfirmed: 0,
  unknown: 0,
};

// 読む起動1回と、その確かめを書く。
function audit(runId: string, counts: Partial<typeof CONFINED> = {}) {
  store.beginReads(runId);
  store.endReads(runId, { ...CONFINED, ...counts });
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

  test("clears the waiting request of a re-review after a fix", () => {
    waiting("fix");

    store.record(review({ trigger: "fix" }));

    expect(
      db.values(sql`SELECT rereview_trigger FROM github_pull_requests`),
    ).toEqual([[null]]);
  });

  test("keeps the trigger of a re-review after a fix", () => {
    store.record(review({ trigger: "fix" }));

    expect(store.findByRunId("run-1")?.trigger).toBe("fix");
  });

  test("does not tie a reply to the record of a re-review after a fix", () => {
    addReply("reply-1");

    store.record(review({ trigger: "fix" }));

    expect(
      db.values(sql`SELECT github_node_id FROM pull_request_review_replies`),
    ).toEqual([]);
  });
});

describe("findRereview", () => {
  test("says the label and no replies for a run with nothing waiting", () => {
    expect(store.findRereview("run-1", "PR_1")).toEqual({
      trigger: "label",
      replies: [],
      previous: null,
      fix: null,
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
    audit("run-1");
    db.run(
      sql`UPDATE runs SET review_report = ${stringifyReviewReport(report("First"))} WHERE id = 'run-1'`,
    );

    expect(store.findRereview("run-2", "PR_1").previous).toEqual({
      reviewId: "review-1",
      headSha: HEAD,
      report: report("First"),
      answers: new Map(),
      trusted: false,
      ranCode: false,
      changes: null,
    });
  });

  test("returns the range of the changes of the previous review", () => {
    const changes = { base: "b".repeat(40), files: ["src/cache.ts"] };
    store.record(review({ createdAt: EARLIER }));
    store.recordChanges("run-1", changes);
    audit("run-1");
    db.run(
      sql`UPDATE runs SET review_report = ${stringifyReviewReport(report("First"))} WHERE id = 'run-1'`,
    );

    expect(store.findRereview("run-2", "PR_1").previous?.changes).toEqual(
      changes,
    );
  });

  test("says that the previous review ran the code when it ran without stopping", () => {
    store.record(review({ createdAt: EARLIER }));
    audit("run-1");
    store.settle("run-1", { executed: true, stopReason: null });
    db.run(
      sql`UPDATE runs SET review_report = ${stringifyReviewReport(report("First"))} WHERE id = 'run-1'`,
    );

    expect(store.findRereview("run-2", "PR_1").previous?.ranCode).toBe(true);
  });

  test("does not say that the previous review ran the code when it stopped running it", () => {
    store.record(review({ createdAt: EARLIER }));
    audit("run-1");
    store.settle("run-1", { executed: true, stopReason: "The head moved" });
    db.run(
      sql`UPDATE runs SET review_report = ${stringifyReviewReport(report("First"))} WHERE id = 'run-1'`,
    );

    expect(store.findRereview("run-2", "PR_1").previous?.ranCode).toBe(false);
  });

  test("looks only before the record of the run", () => {
    store.record(review({ createdAt: EARLIER }));
    audit("run-1");
    store.record(review({ id: "review-2", runId: "run-2", createdAt: NOW }));
    audit("run-2");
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
    audit("run-1");
    store.record(review({ id: "review-2", runId: "run-2", createdAt: NOW }));
    audit("run-2");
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
    audit("run-1");
    db.run(sql`UPDATE runs SET review_report = '{' WHERE id = 'run-1'`);

    expect(store.findRereview("run-2", "PR_1").previous).toBeNull();
  });
});

// 実行 `run-2`(同じタスクの2回目)の再レビューを、失敗した実行 `run-1` の続きとして始める。
function failedReview(
  trigger: "reply" | "relabel" | "fix",
  createdAt = EARLIER,
) {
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
      /** PR が許す方式。省くと、方式と同じ。 */
      readonly allowedMode?: "executing" | "read_only";
      readonly trigger?: "label" | "reply" | "relabel" | "fix";
      /** 頼みに結果を入れた、前のレビュー。省くと、入れていない。 */
      readonly shown?: string;
      readonly at: number;
    },
  ) {
    store.record(
      review({
        id,
        runId,
        mode: options.mode ?? "executing",
        allowedMode: options.allowedMode ?? options.mode ?? "executing",
        trigger: options.trigger ?? "label",
        createdAt: new Date(EARLIER.getTime() + options.at),
      }),
    );
    if (options.shown !== undefined) {
      store.recordPrevious(runId, { reviewId: options.shown, shown: 1 });
    }
    audit(runId);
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

  test("trusts a previous review that only read because of its model", () => {
    reported("review-1", "run-1", {
      mode: "read_only",
      allowedMode: "executing",
      at: 0,
    });

    expect(store.findRereview("run-2", "PR_1").previous?.trusted).toBe(true);
  });

  test("does not trust a previous review that only read, from before the allowed mode was recorded", () => {
    reported("review-1", "run-1", { mode: "read_only", at: 0 });
    db.run(sql`UPDATE pull_request_reviews SET allowed_mode = NULL`);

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
    reported("review-2", "run-2", {
      trigger: "relabel",
      shown: "review-1",
      at: 1000,
    });

    expect(store.findRereview("run-3", "PR_1").previous?.trusted).toBe(false);
  });

  test("starts a new chain at a review by a new label that was not shown the review before it", () => {
    reported("review-1", "run-1", { mode: "read_only", at: 0 });
    reported("review-2", "run-2", { trigger: "relabel", at: 1000 });

    expect(store.findRereview("run-3", "PR_1").previous?.trusted).toBe(true);
  });

  test("does not trust a review by a new label that did not run code", () => {
    reported("review-1", "run-1", { at: 0 });
    reported("review-2", "run-2", {
      mode: "read_only",
      trigger: "relabel",
      at: 1000,
    });

    expect(store.findRereview("run-3", "PR_1").previous?.trusted).toBe(false);
  });

  test("starts no new chain at a review by a reply, even if it was not shown the review before it", () => {
    reported("review-1", "run-1", { mode: "read_only", at: 0 });
    reported("review-2", "run-2", { trigger: "reply", at: 1000 });

    expect(store.findRereview("run-3", "PR_1").previous?.trusted).toBe(false);
  });

  test("does not trust a review whose chain has a reply of another person, even if the reply was before it", () => {
    reported("review-1", "run-1", { at: 0 });
    addReply("reply-1", { reviewId: "review-1", isViewer: false });
    reported("review-2", "run-2", {
      trigger: "relabel",
      shown: "review-1",
      at: 1000,
    });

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

// 前のレビュー(run-1)の指摘を運んで push した、修正の実行と、再レビューを始めた判断を、直に書く。
const PUSHED = "d".repeat(40);

function addFix(
  options: {
    readonly outcome?: string | null;
    readonly fixRunId?: string | null;
    readonly conflictHeadSha?: string | null;
    readonly baseSha?: string | null;
    readonly findingRunId?: string | null;
    /** 前のレビューの PR が許す方式。省くと `executing`。 */
    readonly reviewMode?: string;
  } = {},
) {
  // 前のレビュー。報告と、方式と、判断を持つ。
  store.record(review({ createdAt: EARLIER, mode: "read_only" }));
  db.run(
    sql`UPDATE pull_request_reviews SET mode = 'executing', allowed_mode = ${options.reviewMode ?? "executing"} WHERE run_id = 'run-1'`,
  );
  db.run(
    sql`UPDATE runs SET review_report = ${stringifyReviewReport(report("First"))} WHERE id = 'run-1'`,
  );
  db.run(
    sql`INSERT INTO work_items (id, title, kind, description, position, status, created_at, updated_at, number) VALUES ('origin', 't', 'feature', '', 1, 'in_review', 0, 0, 2)`,
  );
  createSqliteRunRepository(db).add({
    id: "run-fix",
    workItemId: "origin",
    attempt: 1,
    repository: "acme/blog",
    branch: "feature/origin",
    startedAt: NOW,
    extensionRepository: null,
    extensionSha: null,
  });
  db.run(
    sql`UPDATE runs SET base_sha = ${options.baseSha === undefined ? HEAD : options.baseSha}, conflict_head_sha = ${options.conflictHeadSha ?? null}, pushed_sha = ${PUSHED} WHERE id = 'run-fix'`,
  );
  const fixRunId =
    options.fixRunId === undefined ? "run-fix" : options.fixRunId;
  db.run(
    sql`INSERT INTO review_handoffs (run_id, outcome, finding_count, decided_at, fix_rereview_outcome, fix_rereview_run_id, fix_rereview_decided_at) VALUES ('run-1', 'handed_off', 1, 0, ${options.outcome === undefined ? "started" : options.outcome}, ${fixRunId}, 0)`,
  );
  db.run(
    sql`INSERT INTO change_requests (id, work_item_id, origin_run_id, requested_at, run_id) VALUES ('request-1', 'origin', 'run-fix', 0, 'run-fix')`,
  );
  db.run(
    sql`INSERT INTO change_request_entries (id, change_request_id, position, kind, body) VALUES ('entry-1', 'request-1', 0, 'review_finding', 'Body')`,
  );
  db.run(
    sql`INSERT INTO review_finding_handoffs (entry_id, review_run_id, finding_index, reviewed_head_sha, label, title) VALUES ('entry-1', ${options.findingRunId === undefined ? "run-1" : options.findingRunId}, 0, ${HEAD}, 'must', 'One')`,
  );
  waiting("fix");
}

describe("findRereview of a re-review after a fix", () => {
  test("reads what the fix run carried, where it started and what it pushed", () => {
    addFix();

    expect(store.findRereview("run-2", "PR_1").fix).toEqual({
      findings: [{ reviewMode: "executing", reviewedHeadSha: HEAD }],
      preparedHeadSha: HEAD,
      pushedSha: PUSHED,
      carriedCiFix: false,
    });
  });

  // CI のログは、人の同意の外から来るので、それを読んだ実行の push へは、同意を延ばさない。
  test("tells that the fix run also carried a fix of the failed CI", () => {
    addFix();
    db.run(
      sql`INSERT INTO change_request_entries (id, change_request_id, position, kind, body) VALUES ('entry-2', 'request-1', 1, 'auto_ci', 'Body')`,
    );

    const facts = store.findRereview("run-2", "PR_1").fix;

    expect(facts?.carriedCiFix).toBe(true);
    expect(facts == null ? undefined : fixConsentedHead(facts)).toBeNull();
  });

  test("takes the head before the merge of a fix run that resolved a conflict", () => {
    addFix({ baseSha: "e".repeat(40), conflictHeadSha: "f".repeat(40) });

    expect(store.findRereview("run-2", "PR_1").fix?.preparedHeadSha).toBe(
      "f".repeat(40),
    );
  });

  // 決めたこと: 既定のブランチをマージして衝突を解消した修正の実行が push したマージのコミットにも、同意を延ばす。
  // 修正の実行が、そのマージの木で `setup` と検証を流しており、コードを動かすレビューも、同じ `setup` を既定のブランチの設定で流すためである。
  // 理由は docs/reference/safety.md の「直した後の再レビュー」にある。これが変わるときは、文書も変える。
  test("extends the consent to the merge commit that a fix run pushed after it merged the base branch", () => {
    const merge = "e".repeat(40);
    addFix({ baseSha: merge, conflictHeadSha: HEAD });
    db.run(sql`UPDATE runs SET pushed_sha = ${merge} WHERE id = 'run-fix'`);

    const facts = store.findRereview("run-2", "PR_1").fix;

    expect(
      facts === null || facts === undefined ? null : fixConsentedHead(facts),
    ).toBe(merge);
  });

  test("has no head for a fix run that did not record where it started", () => {
    addFix({ baseSha: null });

    expect(store.findRereview("run-2", "PR_1").fix?.preparedHeadSha).toBeNull();
  });

  test("says the method of the review is unknown when the review run is gone", () => {
    addFix({ findingRunId: null });

    expect(store.findRereview("run-2", "PR_1").fix?.findings).toEqual([
      { reviewMode: null, reviewedHeadSha: HEAD },
    ]);
  });

  test("says the method of the review is unknown when its value is not a method", () => {
    addFix({ reviewMode: "odd" });

    expect(store.findRereview("run-2", "PR_1").fix?.findings).toEqual([
      { reviewMode: null, reviewedHeadSha: HEAD },
    ]);
  });

  test("reads the mode of a review from before the allowed mode was recorded", () => {
    addFix();
    db.run(
      sql`UPDATE pull_request_reviews SET allowed_mode = NULL, mode = 'executing' WHERE run_id = 'run-1'`,
    );

    expect(store.findRereview("run-2", "PR_1").fix?.findings).toEqual([
      { reviewMode: "executing", reviewedHeadSha: HEAD },
    ]);
  });

  test("reads the method that the pull request allowed", () => {
    addFix({ reviewMode: "read_only" });

    expect(
      store
        .findRereview("run-2", "PR_1")
        .fix?.findings.map((f) => f.reviewMode),
    ).toEqual(["read_only"]);
  });

  test("reads nothing for a re-review that a label started", () => {
    addFix();
    waiting("relabel");

    expect(store.findRereview("run-2", "PR_1").fix).toBeNull();
  });

  test("reads nothing when the earlier review did not start a re-review after a fix", () => {
    addFix({ outcome: "head_moved" });

    expect(store.findRereview("run-2", "PR_1").fix).toBeNull();
  });

  test("reads nothing when the decision does not name the fix run any more", () => {
    addFix({ fixRunId: null });

    expect(store.findRereview("run-2", "PR_1").fix).toBeNull();
  });

  test("reads nothing when the fix run is gone", () => {
    addFix();
    db.run(sql`PRAGMA foreign_keys = OFF`);
    db.run(sql`UPDATE review_handoffs SET fix_rereview_run_id = 'gone'`);

    expect(store.findRereview("run-2", "PR_1").fix).toBeNull();
  });

  test("reads nothing when no earlier review has a report", () => {
    waiting("fix");

    expect(store.findRereview("run-1", "PR_1").fix).toBeNull();
  });

  test("reads the fix run again for a run that retries a failed re-review", () => {
    addFix();
    store.record(
      review({
        id: "review-2",
        runId: "run-2",
        trigger: "fix",
        createdAt: NOW,
      }),
    );

    expect(store.findRereview("run-3", "PR_1").fix?.pushedSha).toBe(PUSHED);
  });
});

// 修正の実行が運んだ、レビューの指摘の中身を足す。`addFix` の `entry-1` は、`run-1` の指摘 0 番を運ぶ。
function addFinding(
  id: string,
  options: {
    readonly findingIndex?: number;
    readonly reviewRunId?: string;
    readonly requestId?: string;
  } = {},
) {
  db.run(
    sql`INSERT INTO change_request_entries (id, change_request_id, position, kind, body) VALUES (${id}, ${options.requestId ?? "request-1"}, 1, 'review_finding', 'Body')`,
  );
  db.run(
    sql`INSERT INTO review_finding_handoffs (entry_id, review_run_id, finding_index, reviewed_head_sha, label, title) VALUES (${id}, ${options.reviewRunId ?? "run-1"}, ${options.findingIndex ?? 0}, ${HEAD}, 'q', 'Two')`,
  );
}

// 失敗した修正の実行の指摘を持ち越した、2つ目の修正の依頼を足す。
function addSecondRequest() {
  createSqliteRunRepository(db).add({
    id: "run-fix-2",
    workItemId: "origin",
    attempt: 2,
    repository: "acme/blog",
    branch: "feature/origin",
    startedAt: NOW,
    extensionRepository: null,
    extensionSha: null,
  });
  db.run(
    sql`INSERT INTO change_requests (id, work_item_id, origin_run_id, requested_at, run_id) VALUES ('request-2', 'origin', 'run-fix', 0, 'run-fix-2')`,
  );
}

// 中身に、修正の実行の答えを書く。
function answer(
  id: string,
  kind: string | null,
  body: string | null,
  repliedAt = 1000,
) {
  db.run(
    sql`UPDATE change_request_entries SET reply_kind = ${kind}, reply_body = ${body}, replied_at = ${repliedAt} WHERE id = ${id}`,
  );
}

describe("findRereview of a re-review after a fix and the answers of the fix run", () => {
  test("reads the answer that the fix run gave to a finding, with the position of the finding", () => {
    addFix();
    answer("entry-1", "answer", "It is a cache of 5 s.");

    expect(store.findRereview("run-2", "PR_1").previous?.answers).toEqual(
      new Map([[0, { kind: "answer", body: "It is a cache of 5 s." }]]),
    );
  });

  test("leaves out a finding that the fix run did not answer", () => {
    addFix();
    addFinding("entry-2", { findingIndex: 1 });
    answer("entry-2", "decline", "It is on purpose.");

    expect([
      ...(store.findRereview("run-2", "PR_1").previous?.answers.keys() ?? []),
    ]).toEqual([1]);
  });

  test("reads the answers of several findings by their positions", () => {
    addFix();
    addFinding("entry-2", { findingIndex: 1 });
    answer("entry-1", "fix", "Read it once.");
    answer("entry-2", "decline", "It is on purpose.");

    expect(store.findRereview("run-2", "PR_1").previous?.answers).toEqual(
      new Map([
        [0, { kind: "fix", body: "Read it once." }],
        [1, { kind: "decline", body: "It is on purpose." }],
      ]),
    );
  });

  test("reads no answer when the fix run did not answer", () => {
    addFix();

    expect(store.findRereview("run-2", "PR_1").previous?.answers.size).toBe(0);
  });

  test("takes the newest answer of a finding that was carried over to a second fix run", () => {
    addFix();
    addSecondRequest();
    addFinding("entry-2", { requestId: "request-2" });
    answer("entry-1", "decline", "First answer.", 1000);
    answer("entry-2", "fix", "Second answer.", 2000);

    expect(
      store.findRereview("run-2", "PR_1").previous?.answers.get(0),
    ).toEqual({ kind: "fix", body: "Second answer." });
  });

  test("takes the newest answer even when the entry of the older answer sorts last", () => {
    addFix();
    addSecondRequest();
    addFinding("entry-0", { requestId: "request-2" });
    answer("entry-1", "decline", "Newer answer.", 2000);
    answer("entry-0", "fix", "Older answer.", 1000);

    expect(
      store.findRereview("run-2", "PR_1").previous?.answers.get(0),
    ).toEqual({ kind: "decline", body: "Newer answer." });
  });

  test("keeps the answer of the first fix run when the second run left the finding without one", () => {
    addFix();
    addSecondRequest();
    addFinding("entry-2", { requestId: "request-2" });
    answer("entry-1", "answer", "First answer.");

    expect(
      store.findRereview("run-2", "PR_1").previous?.answers.get(0),
    ).toEqual({ kind: "answer", body: "First answer." });
  });

  test("takes the answer of the entry with the larger id when two answers have the same time", () => {
    addFix();
    addSecondRequest();
    addFinding("entry-2", { requestId: "request-2" });
    answer("entry-1", "decline", "Answer of entry 1.", 1000);
    answer("entry-2", "fix", "Answer of entry 2.", 1000);

    expect(
      store.findRereview("run-2", "PR_1").previous?.answers.get(0),
    ).toEqual({ kind: "fix", body: "Answer of entry 2." });
  });

  test("does not read an answer to a finding of another review", () => {
    addFix();
    addFinding("entry-2", { reviewRunId: "run-3" });
    answer("entry-2", "answer", "Answer to another review.");

    expect(store.findRereview("run-2", "PR_1").previous?.answers.size).toBe(0);
  });

  test("does not read an answer to a finding whose review run is gone", () => {
    addFix({ findingRunId: null });
    answer("entry-1", "answer", "Answer.");

    expect(store.findRereview("run-2", "PR_1").previous?.answers.size).toBe(0);
  });

  test("reads no answers for a re-review that replies started", () => {
    addFix();
    answer("entry-1", "answer", "Answer.");
    waiting("reply");

    expect(store.findRereview("run-2", "PR_1").previous?.answers.size).toBe(0);
  });

  test("reads no answers for a re-review that the label started", () => {
    addFix();
    answer("entry-1", "answer", "Answer.");
    waiting("relabel");

    expect(store.findRereview("run-2", "PR_1").previous?.answers.size).toBe(0);
  });

  test("throws for an answer that has a kind and no text", () => {
    addFix();
    answer("entry-1", "answer", null);

    expect(() => store.findRereview("run-2", "PR_1")).toThrow(
      "Invalid finding entry row entry-1: replyBody invalid_value",
    );
  });

  test("throws for an answer that has text and no kind", () => {
    addFix();
    answer("entry-1", null, "Answer.");

    expect(() => store.findRereview("run-2", "PR_1")).toThrow(
      "Invalid finding entry row entry-1: replyKind invalid_value",
    );
  });

  test("throws for an answer whose kind is not known", () => {
    addFix();
    answer("entry-1", "odd", "Answer.");

    expect(() => store.findRereview("run-2", "PR_1")).toThrow(
      "Invalid finding entry row entry-1: replyKind invalid_value",
    );
  });
});

describe("findRereview and a read-only review that may have read outside the work folder", () => {
  // 読むだけのレビューの実行を、記録と、読んだ場所の確かめと、報告の順に書く。`at` が大きいほど、新しい。
  function reviewed(
    number: number,
    options: {
      readonly audit?: Partial<typeof CONFINED> | null;
      readonly mode?: "executing" | "read_only";
      readonly trigger?: "label" | "relabel" | "reply";
    } = {},
  ) {
    const runId = `run-${number}`;
    store.record(
      review({
        id: `review-${number}`,
        runId,
        mode: options.mode ?? "read_only",
        trigger: options.trigger ?? "label",
        createdAt: new Date(EARLIER.getTime() + number),
      }),
    );
    if (options.audit !== null) audit(runId, options.audit);
    db.run(
      sql`UPDATE runs SET review_report = ${stringifyReviewReport(report(`Review ${number}`))} WHERE id = ${runId}`,
    );
  }

  // 投稿できるレビュー、止めるレビューの順の後の、次の再レビューが受け取る前のレビューの概要。
  function previousAfter(
    held: Parameters<typeof reviewed>[1],
  ): string | undefined {
    reviewed(1);
    reviewed(2, { trigger: "relabel", ...held });
    return store.findRereview("run-3", "PR_1").previous?.report.summary;
  }

  test.each([
    ["read outside the folder", { outside: 1 }],
    ["had output of an unknown form", { unknown: 1 }],
    ["has a call without a result", { unconfirmed: 1 }],
    ["has no call that reached a result", { matched: 0 }],
  ])("hands the review before the one that %s", (_name, counts) => {
    expect(previousAfter({ audit: counts })).toBe("Review 1");
  });

  test("hands the review before the one whose reads were not checked", () => {
    expect(previousAfter({ audit: null })).toBe("Review 1");
  });

  test("hands the newest review that read only the folder", () => {
    expect(previousAfter({})).toBe("Review 2");
  });

  test("hands the newest review that ran code without the check of the reads", () => {
    expect(previousAfter({ mode: "executing", audit: null })).toBe("Review 2");
  });

  test("hands no previous review when there is no other", () => {
    reviewed(1, { audit: { outside: 1 } });

    expect(store.findRereview("run-2", "PR_1").previous).toBeNull();
  });

  test("hands the newest review again when its run retries after the held one", () => {
    reviewed(1);
    reviewed(2, { trigger: "relabel", audit: { outside: 1 } });
    store.record(review({ id: "review-3", runId: "run-3" }));

    expect(store.findRereview("run-3", "PR_1").previous?.reviewId).toBe(
      "review-1",
    );
  });

  test("looks back past any number of held reviews", () => {
    for (let number = 4; number <= 11; number += 1) {
      createSqliteRunRepository(db).add({
        id: `run-${number}`,
        workItemId: "item-1",
        attempt: 1,
        repository: "acme/blog",
        branch: "chore/afk-1",
        startedAt: NOW,
        extensionRepository: null,
        extensionSha: null,
      });
    }
    reviewed(1);
    for (let number = 2; number <= 11; number += 1) {
      reviewed(number, { trigger: "relabel", audit: { outside: 1 } });
    }

    expect(store.findRereview("run-12", "PR_1").previous?.reviewId).toBe(
      "review-1",
    );
  });

  test("treats a review of an unknown mode as a read-only one", () => {
    reviewed(1, { mode: "executing", audit: null });
    db.run(sql`UPDATE pull_request_reviews SET mode = 'odd'`);

    expect(store.findRereview("run-2", "PR_1").previous).toBeNull();
  });

  test("does not trust a review whose chain has a held review", () => {
    reviewed(1, { audit: { outside: 1 } });
    reviewed(2, { mode: "executing", trigger: "reply" });

    expect(store.findRereview("run-3", "PR_1").previous?.trusted).toBe(false);
  });

  test("trusts a review by a new label after a held review, whose text it never got", () => {
    reviewed(1, { audit: { outside: 1 } });
    reviewed(2, { mode: "executing", trigger: "relabel" });

    expect(store.findRereview("run-3", "PR_1").previous?.trusted).toBe(true);
  });

  test("hands the older trusted review when the newest one is held", () => {
    reviewed(1, { mode: "executing" });
    reviewed(2, { trigger: "relabel", audit: { outside: 1 } });

    expect(store.findRereview("run-3", "PR_1").previous).toMatchObject({
      reviewId: "review-1",
      trusted: true,
    });
  });
});
