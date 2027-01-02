import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type {
  HandOff,
  HandoffCandidate,
  ReviewHandoffStore,
} from "@/server/application/ports/review-handoff-store";
import type { NewFindingEntry } from "@/server/domain/change-request";
import {
  FINDING_FIX_LIMIT,
  type ReviewReport,
} from "@/server/domain/pull-request-review";
import type { NewWorkItem } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteChangeRequestRepository } from "@/server/infrastructure/db/sqlite-change-request-repository";
import { createSqliteCiRepairStore } from "@/server/infrastructure/db/sqlite-ci-repair-store";
import { createSqliteReviewHandoffStore } from "@/server/infrastructure/db/sqlite-review-handoff-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const NOW = new Date("2026-12-09T13:00:00.000Z");
const HEAD = "a".repeat(40);

function report(overrides: Partial<ReviewReport> = {}): ReviewReport {
  return {
    outcome: "reviewed",
    stopReason: null,
    summary: "Done.",
    findings: [
      {
        path: "a.ts",
        line: 1,
        label: "imo",
        depth: null,
        aspect: null,
        title: "One",
        body: "One.",
        checked: [],
      },
      {
        path: null,
        line: null,
        label: "nits",
        depth: null,
        aspect: null,
        title: "Two",
        body: "Two.",
        checked: [],
      },
    ],
    unverified: [],
    checked: [],
    ciFailed: false,
    aspects: null,
    headSha: HEAD,
    mode: "executing",
    executed: true,
    ranPrCode: null,
    previous: null,
    unstructured: false,
    truncated: false,
    ...overrides,
  };
}

let db: AppDatabase;
let store: ReviewHandoffStore;

beforeEach(() => {
  db = openTestDatabase();
  store = createSqliteReviewHandoffStore(db);
  // PR の記録の行。レビューは、この PR を指す。
  db.run(
    sql`INSERT INTO github_pull_requests (github_node_id, repository_full_name, repository_github_id, number, url, trigger, disposition, decided_at) VALUES ('PR_1', 'acme/blog', 'R_1', 7, 'https://github.com/acme/blog/pull/7', 'label', 'added', ${NOW.getTime()})`,
  );
});

afterEach(() => {
  db.$client.close();
});

function workItem(
  id: string,
  overrides: Partial<NewWorkItem> = {},
): NewWorkItem {
  return {
    id,
    title: `Title of ${id}`,
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    source: "ui",
    status: "in_review",
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

// ファクトリーが PR を作った、確認待ちのタスクと、その実行を足す。`pushedSha` は、push したコミット。
function addOrigin(id = "origin", pushedSha: string | null = HEAD) {
  createSqliteWorkItemRepository(db).add(workItem(id));
  const runs = createSqliteRunRepository(db);
  runs.add({
    extensionRepository: null,
    extensionSha: null,
    id: `run-${id}`,
    workItemId: id,
    attempt: 1,
    repository: "acme/blog",
    branch: `feature/${id}`,
    startedAt: NOW,
  });
  runs.update(`run-${id}`, {
    result: "succeeded",
    prNumber: 7,
    prUrl: "https://github.com/acme/blog/pull/7",
    pushedSha,
  });
}

type ReviewOptions = {
  readonly status?: string;
  readonly report?: ReviewReport | null;
  readonly mode?: string;
  readonly trigger?: string;
  readonly createdAt?: Date;
  readonly attempt?: number;
  readonly deleted?: boolean;
  readonly result?: "succeeded" | "failed";
  readonly postState?: string;
  readonly postRequestedAt?: Date;
};

// レビューのタスクと、その実行と、実行の記録を足す。同じタスクに、続けて足せる(`attempt` を変える)。
function addReview(id: string, options: ReviewOptions = {}) {
  const runs = createSqliteRunRepository(db);
  const items = createSqliteWorkItemRepository(db);
  const attempt = options.attempt ?? 1;
  if (items.findById(id) === undefined) {
    items.add(
      workItem(id, {
        kind: "review",
        source: "github_pull_request",
        status: "todo",
      }),
    );
  }
  db.run(
    sql`UPDATE work_items SET status = ${options.status ?? "reported"}, deleted_at = ${options.deleted === true ? NOW.getTime() : null} WHERE id = ${id}`,
  );
  const runId = `run-${id}-${attempt}`;
  const startedAt = new Date(
    (options.createdAt ?? NOW).getTime() + attempt * 1000,
  );
  runs.add({
    extensionRepository: null,
    extensionSha: null,
    id: runId,
    workItemId: id,
    attempt,
    repository: "acme/blog",
    branch: `review/${runId}`,
    startedAt,
  });
  const reported = options.report === undefined ? report() : options.report;
  runs.update(runId, {
    result: options.result ?? "succeeded",
    finishedAt: startedAt,
    ...(reported === null ? {} : { reviewReport: reported }),
  });
  db.run(
    sql`INSERT INTO pull_request_reviews (id, run_id, github_node_id, head_sha, viewer_login, config_sha, mode, trigger, draft_policy, executed, post_requested_at, created_at) VALUES (${`review-${runId}`}, ${runId}, 'PR_1', ${HEAD}, 'me', ${HEAD}, ${options.mode ?? "executing"}, ${options.trigger ?? "label"}, 'others', 0, ${options.postRequestedAt?.getTime() ?? null}, ${startedAt.getTime()})`,
  );
  if (options.postState !== undefined) {
    db.run(
      sql`INSERT INTO pull_request_review_posts (id, review_id, state, attempts, draft, comments_read, updated_at) VALUES (${`post-${runId}`}, ${`review-${runId}`}, ${options.postState}, 1, 0, 1, ${NOW.getTime()})`,
    );
  }
  return runId;
}

function entries(count: number): NewFindingEntry[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `entry-${index}`,
    kind: "review_finding" as const,
    body: `Body ${index}`,
    github: null,
    finding: {
      reviewRunId: "run-review-1",
      index,
      reviewedHeadSha: HEAD,
      label: "imo" as const,
      depth: null,
      aspect: null,
      path: "a.ts",
      line: index + 1,
      title: `Title ${index}`,
    },
  }));
}

function handOff(runId: string, overrides: Partial<HandOff> = {}): HandOff {
  return {
    runId,
    pullRequestId: "PR_1",
    workItemId: "origin",
    originRunId: "run-origin",
    reviewedHeadSha: HEAD,
    entries: entries(2).map((entry) => ({
      ...entry,
      finding: { ...entry.finding, reviewRunId: runId },
    })),
    carried: [],
    newRequestId: "request-1",
    maxEntries: 50,
    roundLimit: FINDING_FIX_LIMIT,
    at: NOW,
    ...overrides,
  };
}

// 判断していない実行のうち、値が正しい実行だけ。
function undecided(): HandoffCandidate[] {
  return store
    .listUndecided()
    .flatMap((read) => (read.kind === "candidate" ? [read.candidate] : []));
}

describe("listUndecided", () => {
  test("returns the latest run of a review item that holds a report", () => {
    addOrigin();
    const runId = addReview("review-1", { postState: "posted" });

    expect(undecided()).toEqual([
      {
        runId,
        reviewItemId: "review-1",
        pullRequest: {
          id: "PR_1",
          repository: "acme/blog",
          repositoryId: "R_1",
          number: 7,
          url: "https://github.com/acme/blog/pull/7",
        },
        report: report(),
        findingCount: 2,
        trusted: true,
        allowedMode: "executing",
        post: "posted",
        postRequested: false,
        finishedAt: new Date(NOW.getTime() + 1000),
        rounds: 0,
      },
    ]);
  });

  test("tells that a human asked for the post", () => {
    addReview("review-1", { postRequestedAt: NOW });

    expect(undecided().map((candidate) => candidate.postRequested)).toEqual([
      true,
    ]);
  });

  test("has no post state when nothing was posted", () => {
    addReview("review-1");

    expect(undecided().map((candidate) => candidate.post)).toEqual([null]);
  });

  test.each(["done", "canceled"])(
    "returns an item that is %s, to record why nothing is handed off",
    (status) => {
      addReview("review-1", { status });

      expect(undecided()).toHaveLength(1);
    },
  );

  test.each(["todo", "running", "failed", "on_hold"])(
    "does not return an item that is %s",
    (status) => {
      addReview("review-1", { status });

      expect(undecided()).toEqual([]);
    },
  );

  test("does not return a deleted item", () => {
    addReview("review-1", { deleted: true });

    expect(undecided()).toEqual([]);
  });

  test("does not return a run without a report", () => {
    addReview("review-1", { report: null });

    expect(undecided()).toEqual([]);
  });

  test("does not return a run that did not succeed", () => {
    addReview("review-1", { result: "failed" });

    expect(undecided()).toEqual([]);
  });

  test("does not return a run that is not the latest of its item", () => {
    addReview("review-1", { attempt: 1 });
    addReview("review-1", { attempt: 2, report: null, status: "reported" });

    expect(undecided()).toEqual([]);
  });

  test("returns the report as null when it cannot be read", () => {
    const runId = addReview("review-1");
    db.run(sql`UPDATE runs SET review_report = '{' WHERE id = ${runId}`);

    expect(undecided()[0]).toMatchObject({
      report: null,
      findingCount: 0,
    });
  });

  test("does not return a run that has a decision", () => {
    const runId = addReview("review-1");
    store.refuse(runId, "no_findings", 0, NOW);

    expect(undecided()).toEqual([]);
  });

  test("returns the older run first", () => {
    const later = addReview("review-2", { createdAt: new Date("2026-12-10") });
    const first = addReview("review-1");

    expect(undecided().map((candidate) => candidate.runId)).toEqual([
      first,
      later,
    ]);
  });

  test("returns a post state that the factory does not know as an invalid row", () => {
    addReview("review-1", { postState: "weird" });

    expect(
      store
        .listUndecided()
        .map((read) =>
          read.kind === "invalid" ? String(read.error) : read.kind,
        ),
    ).toEqual([
      "Error: Invalid pull request review post row of run run-review-1-1: state invalid_value",
    ]);
  });

  test("returns a trigger that the factory does not know as an invalid row", () => {
    addReview("review-1", { trigger: "weird" });

    expect(
      store
        .listUndecided()
        .map((read) =>
          read.kind === "invalid" ? String(read.error) : read.kind,
        ),
    ).toEqual([
      "Error: Invalid pull request review row review-run-review-1-1: trigger invalid_value",
    ]);
  });

  test("still returns the other runs when one row is invalid", () => {
    addReview("review-1", { postState: "weird" });
    addReview("review-2", { createdAt: new Date("2026-12-10") });

    expect(store.listUndecided().map((read) => read.kind)).toEqual([
      "invalid",
      "candidate",
    ]);
  });

  test("names the run of an invalid row", () => {
    const runId = addReview("review-1", { postState: "weird" });

    expect(
      store
        .listUndecided()
        .map((read) => (read.kind === "invalid" ? read.runId : undefined)),
    ).toEqual([runId]);
  });

  test("returns the time the review finished", () => {
    addReview("review-1");

    expect(undecided()[0]?.finishedAt).toEqual(new Date(NOW.getTime() + 1000));
  });
});

describe("findUndecided", () => {
  test("returns the candidate of the run", () => {
    addReview("review-1");
    const runId = addReview("review-2");

    expect(store.findUndecided(runId)?.reviewItemId).toBe("review-2");
  });

  test("does not return a run that has a decision", () => {
    const runId = addReview("review-1");
    store.refuse(runId, "no_findings", 0, NOW);

    expect(store.findUndecided(runId)).toBeUndefined();
  });

  test("does not return a run that is not a candidate", () => {
    const runId = addReview("review-1", { status: "running" });

    expect(store.findUndecided(runId)).toBeUndefined();
  });

  test("throws for a row that is not valid", () => {
    const runId = addReview("review-1", { postState: "weird" });

    expect(() => store.findUndecided(runId)).toThrow(
      "Invalid pull request review post row of run run-review-1-1: state invalid_value",
    );
  });
});

describe("the chain of the review that may hold text of others", () => {
  test("is trusted for a review that ran code from the start", () => {
    addReview("review-1");

    expect(undecided()[0]?.trusted).toBe(true);
  });

  test("is not trusted for a review that only read", () => {
    addReview("review-1", { mode: "read_only" });

    expect(undecided()[0]?.trusted).toBe(false);
  });

  test.each([
    ["executing", "executing"],
    ["read_only", "read_only"],
    ["odd", "read_only"],
  ] as const)(
    "tells what the pull request of a review that only read allowed: %s",
    (stored, allowedMode) => {
      addReview("review-1", { mode: "read_only" });
      db.run(sql`UPDATE pull_request_reviews SET allowed_mode = ${stored}`);

      expect(undecided()[0]?.allowedMode).toBe(allowedMode);
    },
  );

  test("is not trusted when an earlier review of the pull request only read", () => {
    addReview("review-old", {
      mode: "read_only",
      trigger: "reply",
      createdAt: new Date("2026-12-09T12:00:00.000Z"),
    });
    addReview("review-1", { trigger: "reply" });

    expect(
      undecided().find((candidate) => candidate.reviewItemId === "review-1")
        ?.trusted,
    ).toBe(false);
  });

  test("is not trusted when a person other than the user replied", () => {
    const runId = addReview("review-1");
    db.run(
      sql`INSERT INTO pull_request_review_replies (github_node_id, pull_request_id, review_comment_id, disposition, review_id, author_is_viewer, created_at, seen_at) VALUES ('c1', 'PR_1', 'rc', 'counted', ${`review-${runId}`}, 0, 1, 1)`,
    );

    expect(undecided()[0]?.trusted).toBe(false);
  });

  test("does not look beyond the review of a new label that was not shown the one before it", () => {
    addReview("review-old", {
      mode: "read_only",
      createdAt: new Date("2026-12-09T12:00:00.000Z"),
    });
    addReview("review-1", { trigger: "relabel" });

    expect(
      undecided().find((candidate) => candidate.reviewItemId === "review-1")
        ?.trusted,
    ).toBe(true);
  });

  test("looks beyond the review of a new label that was shown the one before it", () => {
    addReview("review-old", {
      mode: "read_only",
      createdAt: new Date("2026-12-09T12:00:00.000Z"),
    });
    const runId = addReview("review-1", { trigger: "relabel" });
    db.run(
      sql`UPDATE pull_request_reviews SET previous_review_id = 'review-old', previous_shown = 1 WHERE run_id = ${runId}`,
    );

    expect(
      undecided().find((candidate) => candidate.reviewItemId === "review-1")
        ?.trusted,
    ).toBe(false);
  });

  test("does not look beyond the review of the label", () => {
    addReview("review-old", {
      mode: "read_only",
      createdAt: new Date("2026-12-09T11:00:00.000Z"),
    });
    addReview("review-label", {
      createdAt: new Date("2026-12-09T12:00:00.000Z"),
    });
    addReview("review-1", { trigger: "reply" });

    expect(
      undecided().find((candidate) => candidate.reviewItemId === "review-1")
        ?.trusted,
    ).toBe(true);
  });
});

describe("the rounds that handed off findings", () => {
  // 決めた判断を、レビューの実行ごとに足す。
  function decide(runId: string, outcome: string) {
    db.run(
      sql`INSERT INTO review_handoffs (run_id, outcome, finding_count, decided_at) VALUES (${runId}, ${outcome}, 1, ${NOW.getTime()})`,
    );
  }

  test("counts the reviews before this one that handed off", () => {
    decide(
      addReview("review-a", {
        createdAt: new Date("2026-12-09T09:00:00.000Z"),
      }),
      "handed_off",
    );
    decide(
      addReview("review-b", {
        trigger: "reply",
        createdAt: new Date("2026-12-09T10:00:00.000Z"),
      }),
      "handed_off",
    );
    addReview("review-c", {
      trigger: "reply",
      createdAt: new Date("2026-12-09T11:00:00.000Z"),
    });

    expect(undecided()[0]?.rounds).toBe(2);
  });

  test("does not count a review that handed nothing off", () => {
    decide(
      addReview("review-a", {
        createdAt: new Date("2026-12-09T09:00:00.000Z"),
      }),
      "no_findings",
    );
    addReview("review-c", {
      trigger: "reply",
      createdAt: new Date("2026-12-09T11:00:00.000Z"),
    });

    expect(undecided()[0]?.rounds).toBe(0);
  });

  test("starts again at a review that a person asked for by labeling again", () => {
    decide(
      addReview("review-a", {
        createdAt: new Date("2026-12-09T09:00:00.000Z"),
      }),
      "handed_off",
    );
    decide(
      addReview("review-b", {
        trigger: "relabel",
        createdAt: new Date("2026-12-09T10:00:00.000Z"),
      }),
      "handed_off",
    );
    addReview("review-c", {
      trigger: "reply",
      createdAt: new Date("2026-12-09T11:00:00.000Z"),
    });

    expect(undecided()[0]?.rounds).toBe(1);
  });

  test("counts nothing for a review that a person asked for by labeling again", () => {
    decide(
      addReview("review-a", {
        createdAt: new Date("2026-12-09T09:00:00.000Z"),
      }),
      "handed_off",
    );
    addReview("review-b", {
      trigger: "relabel",
      createdAt: new Date("2026-12-09T10:00:00.000Z"),
    });

    expect(undecided()[0]?.rounds).toBe(0);
  });

  test("counts the re-reviews after a fix as rounds of the same count", () => {
    decide(
      addReview("review-a", {
        createdAt: new Date("2026-12-09T09:00:00.000Z"),
      }),
      "handed_off",
    );
    decide(
      addReview("review-b", {
        trigger: "fix",
        createdAt: new Date("2026-12-09T10:00:00.000Z"),
      }),
      "handed_off",
    );
    decide(
      addReview("review-c", {
        trigger: "fix",
        createdAt: new Date("2026-12-09T11:00:00.000Z"),
      }),
      "handed_off",
    );
    addReview("review-d", {
      trigger: "fix",
      createdAt: new Date("2026-12-09T12:00:00.000Z"),
    });

    expect(undecided()[0]?.rounds).toBe(FINDING_FIX_LIMIT);
  });

  test("starts again after the label is put on again, even in the middle of the re-reviews after a fix", () => {
    decide(
      addReview("review-a", {
        createdAt: new Date("2026-12-09T09:00:00.000Z"),
      }),
      "handed_off",
    );
    decide(
      addReview("review-b", {
        trigger: "relabel",
        createdAt: new Date("2026-12-09T10:00:00.000Z"),
      }),
      "handed_off",
    );
    decide(
      addReview("review-c", {
        trigger: "fix",
        createdAt: new Date("2026-12-09T11:00:00.000Z"),
      }),
      "handed_off",
    );
    addReview("review-d", {
      trigger: "fix",
      createdAt: new Date("2026-12-09T12:00:00.000Z"),
    });

    expect(undecided()[0]?.rounds).toBe(2);
  });
});

describe("refuse", () => {
  test("writes the reason of the decision once", () => {
    const runId = addReview("review-1");

    expect(store.refuse(runId, "setting_off", 2, NOW)).toBe(true);
    expect(store.refuse(runId, "label_missing", 2, NOW)).toBe(false);
    expect(store.findByRunId(runId)).toEqual({
      outcome: "setting_off",
      findingCount: 2,
      decidedAt: NOW,
    });
  });
});

describe("handOff", () => {
  function setUpRun() {
    addOrigin();
    return addReview("review-1");
  }

  test("creates a request with one entry for each finding", () => {
    const runId = setUpRun();

    const result = store.handOff(handOff(runId));
    const request =
      createSqliteChangeRequestRepository(db).findQueued("origin");

    expect([
      result.kind,
      request?.originRunId,
      request?.entries.length,
    ]).toEqual(["created", "run-origin", 2]);
  });

  test("writes where each entry came from", () => {
    const runId = setUpRun();

    store.handOff(handOff(runId));
    const request =
      createSqliteChangeRequestRepository(db).findQueued("origin");

    expect(request?.entries.map((entry) => entry.finding)).toEqual([
      {
        reviewRunId: runId,
        index: 0,
        reviewedHeadSha: HEAD,
        label: "imo",
        depth: null,
        path: "a.ts",
        line: 1,
        title: "Title 0",
      },
      {
        reviewRunId: runId,
        index: 1,
        reviewedHeadSha: HEAD,
        label: "imo",
        depth: null,
        path: "a.ts",
        line: 2,
        title: "Title 1",
      },
    ]);
  });

  test("records the decision in the same write", () => {
    const runId = setUpRun();

    store.handOff(handOff(runId));

    expect(store.findByRunId(runId)).toEqual({
      outcome: "handed_off",
      findingCount: 2,
      decidedAt: NOW,
    });
  });

  describe("a request that is waiting and holds something other than findings", () => {
    const TYPED = {
      id: "typed",
      kind: "screen" as const,
      body: "Fix it.",
      github: null,
    };
    const COMMENT = {
      id: "comment",
      kind: "issue_comment" as const,
      body: "Please.",
      github: {
        nodeId: "N",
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
        commentedAt: NOW,
      },
    };
    const CONFLICT = {
      id: "conflict",
      kind: "auto_conflict" as const,
      body: "Resolve.",
      github: null,
    };

    const HUMAN_CONFLICT = {
      ...CONFLICT,
      id: "human",
      kind: "conflict" as const,
    };

    function queue(
      ...entries: (
        typeof TYPED | typeof COMMENT | typeof CONFLICT | typeof HUMAN_CONFLICT
      )[]
    ) {
      createSqliteChangeRequestRepository(db).add({
        id: "request-0",
        workItemId: "origin",
        originRunId: "run-origin",
        requestedAt: NOW,
        entries,
      });
    }

    const queuedEntryIds = () =>
      createSqliteChangeRequestRepository(db)
        .findQueued("origin")
        ?.entries.map((entry) => entry.id);

    // 自動の解消だけの依頼は、指摘の扱いが決まるまで始まらない。待つと、互いに待ち続ける。
    test("takes the place of a conflict resolution that the factory queued", () => {
      const runId = setUpRun();
      queue(CONFLICT);

      expect([store.handOff(handOff(runId)), queuedEntryIds()]).toEqual([
        { kind: "replaced" },
        ["entry-0", "entry-1"],
      ]);
    });

    test("takes the place of a fix of the failed CI, which goes back to waiting", () => {
      const runId = setUpRun();
      const repairs = createSqliteCiRepairStore(db);
      repairs.recordFailed({
        id: "repair-1",
        workItemId: "origin",
        originRunId: "run-origin",
        headSha: HEAD,
        at: NOW,
      });
      repairs.startFix("repair-1", {
        cause: "pull_request",
        at: NOW,
        request: {
          id: "request-0",
          workItemId: "origin",
          originRunId: "run-origin",
          requestedAt: NOW,
          entries: [{ ...CONFLICT, id: "ci", kind: "auto_ci" }],
        },
      });

      expect([store.handOff(handOff(runId)), queuedEntryIds()]).toEqual([
        { kind: "replaced" },
        ["entry-0", "entry-1"],
      ]);
      expect(repairs.listByOrigin("run-origin")).toEqual([
        {
          kind: "repair",
          repair: expect.objectContaining({ state: "detected", cause: null }),
        },
      ]);
      expect(repairs.listFixes()).toEqual([]);
    });

    test("puts the carried entries in front when it takes the place of a conflict resolution", () => {
      const runId = setUpRun();
      queue(CONFLICT);

      store.handOff(handOff(runId, { carried: [{ ...TYPED, id: "carried" }] }));

      expect(queuedEntryIds()).toEqual(["carried", "entry-0", "entry-1"]);
    });

    test("waits while a comment is next to the conflict resolution of the factory", () => {
      const runId = setUpRun();
      queue(CONFLICT, COMMENT);

      expect([store.handOff(handOff(runId)), queuedEntryIds()]).toEqual([
        { kind: "waiting" },
        ["conflict", "comment"],
      ]);
    });

    test.each([
      ["a typed entry", TYPED],
      ["a comment of GitHub", COMMENT],
      ["a conflict resolution that a human asked for", HUMAN_CONFLICT],
    ] as const)("waits while it holds %s", (_case, entry) => {
      const runId = setUpRun();
      queue(entry);

      expect(store.handOff(handOff(runId))).toEqual({ kind: "waiting" });
    });

    // 種別は DB で検査しないので、知らない値の行がありうる。何の中身か分からないので、差し替えも足しもしない。
    test("waits while it holds an entry of a kind that it does not know", () => {
      const runId = setUpRun();
      queue(CONFLICT);
      db.run(sql`UPDATE change_request_entries SET kind = 'unknown'`);

      expect(store.handOff(handOff(runId))).toEqual({ kind: "waiting" });
    });

    test("writes no decision and appends nothing while it waits", () => {
      const runId = setUpRun();
      queue(TYPED);

      store.handOff(handOff(runId));

      expect([
        store.findByRunId(runId),
        createSqliteChangeRequestRepository(db)
          .findQueued("origin")
          ?.entries.map((entry) => entry.id),
      ]).toEqual([undefined, ["typed"]]);
    });

    test("hands off once the request has started", () => {
      const runId = setUpRun();
      queue(TYPED);
      db.run(sql`UPDATE change_requests SET run_id = 'run-origin'`);

      expect(store.handOff(handOff(runId)).kind).toBe("created");
    });
  });

  describe("the entries that are carried from a run that failed", () => {
    const CARRIED = {
      id: "carried-0",
      kind: "screen" as const,
      body: "Carried.",
      github: null,
    };

    function carriedIds() {
      return createSqliteChangeRequestRepository(db)
        .findQueued("origin")
        ?.entries.map((entry) => entry.id);
    }

    test("goes in front of the findings of a new request", () => {
      const runId = setUpRun();

      store.handOff(handOff(runId, { carried: [CARRIED] }));

      expect(carriedIds()).toEqual(["carried-0", "entry-0", "entry-1"]);
    });

    test("is not written when the findings are added to a request that is waiting", () => {
      const first = setUpRun();
      store.handOff(handOff(first));
      const second = addReview("review-2", {
        trigger: "relabel",
        createdAt: new Date(NOW.getTime() + 10_000),
      });

      store.handOff(
        handOff(second, {
          carried: [CARRIED],
          entries: entries(1).map((entry) => ({
            ...entry,
            id: "second-0",
            finding: { ...entry.finding, reviewRunId: second },
          })),
        }),
      );

      expect(carriedIds()).toEqual(["second-0"]);
    });

    test("counts toward the room of the new request", () => {
      const runId = setUpRun();

      expect(
        store.handOff(handOff(runId, { carried: [CARRIED], maxEntries: 2 })),
      ).toEqual({ kind: "waiting" });
    });

    test("writes the origin of a finding that it carries", () => {
      const runId = setUpRun();
      const [finding] = entries(1);

      store.handOff(
        handOff(runId, {
          carried:
            finding === undefined
              ? []
              : [
                  {
                    ...finding,
                    id: "carried-f",
                    finding: { ...finding.finding, reviewRunId: runId },
                  },
                ],
        }),
      );

      expect(
        db
          .all<{ entry_id: string }>(
            sql`SELECT entry_id FROM review_finding_handoffs WHERE entry_id = 'carried-f'`,
          )
          .map((row) => row.entry_id),
      ).toEqual(["carried-f"]);
    });
  });

  describe("a retried review of the same head, while the first request is still waiting", () => {
    // 2つ目のレビュー(やり直し)が渡す、別の ID の中身。
    function secondHandOff(runId: string, overrides: Partial<HandOff> = {}) {
      return handOff(runId, {
        entries: entries(2).map((entry, index) => ({
          ...entry,
          id: `second-${index}`,
          finding: { ...entry.finding, reviewRunId: runId },
        })),
        ...overrides,
      });
    }

    function setUpRetry() {
      const first = setUpRun();
      store.handOff(handOff(first));
      const second = addReview("review-2", {
        trigger: "relabel",
        createdAt: new Date(NOW.getTime() + 10_000),
      });
      return { first, second };
    }

    function waitingIds() {
      return createSqliteChangeRequestRepository(db)
        .findQueued("origin")
        ?.entries.map((entry) => entry.id);
    }

    test("replaces the findings of the first review", () => {
      const { second } = setUpRetry();

      store.handOff(secondHandOff(second));

      expect(waitingIds()).toEqual(["second-0", "second-1"]);
    });

    test("tells that it appended to the request that was waiting", () => {
      const { second } = setUpRetry();

      expect(store.handOff(secondHandOff(second)).kind).toBe("appended");
    });

    test("removes the origin of the findings that it replaced", () => {
      const { second } = setUpRetry();

      store.handOff(secondHandOff(second));

      expect(
        db
          .all<{ entry_id: string }>(
            sql`SELECT entry_id FROM review_finding_handoffs ORDER BY entry_id`,
          )
          .map((row) => row.entry_id),
      ).toEqual(["second-0", "second-1"]);
    });

    test("keeps the findings of a review of another head", () => {
      const { second } = setUpRetry();
      db.run(
        sql`UPDATE review_finding_handoffs SET reviewed_head_sha = ${"b".repeat(40)}`,
      );

      store.handOff(secondHandOff(second));

      expect(waitingIds()).toEqual([
        "entry-0",
        "entry-1",
        "second-0",
        "second-1",
      ]);
    });

    test("counts the room after the replaced findings are gone", () => {
      const { second } = setUpRetry();

      expect(store.handOff(secondHandOff(second, { maxEntries: 2 })).kind).toBe(
        "appended",
      );
    });

    test("waits, and replaces nothing, when there is no room even then", () => {
      const { second } = setUpRetry();

      store.handOff(secondHandOff(second, { maxEntries: 1 }));

      expect(waitingIds()).toEqual(["entry-0", "entry-1"]);
    });

    test("puts the new entries where the replaced ones were", () => {
      const { second } = setUpRetry();

      store.handOff(secondHandOff(second));

      expect(
        db
          .all<{ id: string; position: number }>(
            sql`SELECT id, position FROM change_request_entries ORDER BY position`,
          )
          .map((row) => [row.id, row.position]),
      ).toEqual([
        ["second-0", 0],
        ["second-1", 1],
      ]);
    });
  });

  test("hands off nothing a second time", () => {
    const runId = setUpRun();
    store.handOff(handOff(runId));

    const second = store.handOff(
      handOff(runId, {
        entries: entries(2).map((entry) => ({
          ...entry,
          id: `again-${entry.id}`,
        })),
      }),
    );

    expect([
      second.kind,
      createSqliteChangeRequestRepository(db).findQueued("origin")?.entries
        .length,
    ]).toEqual(["already", 2]);
  });

  test("writes nothing when the decision was written before", () => {
    const runId = setUpRun();
    store.refuse(runId, "setting_off", 2, NOW);

    store.handOff(handOff(runId));

    expect(
      createSqliteChangeRequestRepository(db).findQueued("origin"),
    ).toBeUndefined();
  });

  test("refuses when the origin was deleted", () => {
    const runId = setUpRun();
    db.run(sql`UPDATE work_items SET deleted_at = 1 WHERE id = 'origin'`);

    expect(store.handOff(handOff(runId))).toEqual({
      kind: "refused",
      reason: "origin_not_in_review",
    });
  });

  test("records the reason that it refused", () => {
    const runId = setUpRun();
    db.run(sql`UPDATE work_items SET status = 'done' WHERE id = 'origin'`);

    store.handOff(handOff(runId));

    expect(store.findByRunId(runId)).toEqual({
      outcome: "origin_not_in_review",
      findingCount: 2,
      decidedAt: NOW,
    });
  });

  test("refuses when the request that is waiting is for another pull request", () => {
    const runId = setUpRun();
    createSqliteRunRepository(db).add({
      extensionRepository: null,
      extensionSha: null,
      id: "run-old",
      workItemId: "origin",
      attempt: 0,
      repository: "acme/blog",
      branch: "feature/old",
      startedAt: NOW,
    });
    createSqliteChangeRequestRepository(db).add({
      id: "request-0",
      workItemId: "origin",
      originRunId: "run-old",
      requestedAt: NOW,
      entries: [{ id: "typed", kind: "screen", body: "Fix it.", github: null }],
    });

    expect(store.handOff(handOff(runId))).toEqual({
      kind: "refused",
      reason: "not_current_pull_request",
    });
  });

  test("refuses when the factory pushed after the reviewed head", () => {
    const runId = setUpRun();

    expect(
      store.handOff(handOff(runId, { reviewedHeadSha: "b".repeat(40) })),
    ).toEqual({ kind: "refused", reason: "head_moved" });
  });

  test("refuses when the factory never pushed", () => {
    addOrigin("origin", null);
    const runId = addReview("review-1");

    expect(store.handOff(handOff(runId))).toEqual({
      kind: "refused",
      reason: "head_moved",
    });
  });

  test("counts no rounds for a run that has no record of a review", () => {
    addOrigin();

    expect(store.handOff(handOff("run-origin")).kind).toBe("created");
  });

  test("counts the push of a revision run as a push of the factory", () => {
    const runId = setUpRun();
    createSqliteRunRepository(db).add({
      extensionRepository: null,
      extensionSha: null,
      id: "run-revision",
      workItemId: "origin",
      attempt: 2,
      repository: "acme/blog",
      branch: "feature/origin",
      startedAt: new Date(NOW.getTime() + 60_000),
    });
    createSqliteRunRepository(db).update("run-revision", {
      originRunId: "run-origin",
      result: "succeeded",
      pushedSha: "c".repeat(40),
    });

    expect(store.handOff(handOff(runId))).toEqual({
      kind: "refused",
      reason: "head_moved",
    });
  });

  test("refuses at the limit of the rounds", () => {
    addOrigin();
    for (const name of ["a", "b", "c"]) {
      db.run(
        sql`INSERT INTO review_handoffs (run_id, outcome, finding_count, decided_at) VALUES (${addReview(`review-${name}`, { trigger: name === "a" ? "label" : "reply", createdAt: new Date(`2026-12-09T0${name === "a" ? 1 : name === "b" ? 2 : 3}:00:00.000Z`) })}, 'handed_off', 1, ${NOW.getTime()})`,
      );
    }
    const runId = addReview("review-d", {
      trigger: "reply",
      createdAt: new Date("2026-12-09T04:00:00.000Z"),
    });

    expect(store.handOff(handOff(runId))).toEqual({
      kind: "refused",
      reason: "limit_reached",
    });
  });

  test("hands off again after a person labels again", () => {
    addOrigin();
    for (const [name, trigger, hour] of [
      ["a", "label", "01"],
      ["b", "reply", "02"],
      ["c", "reply", "03"],
      ["d", "relabel", "04"],
    ] as const) {
      db.run(
        sql`INSERT INTO review_handoffs (run_id, outcome, finding_count, decided_at) VALUES (${addReview(`review-${name}`, { trigger, createdAt: new Date(`2026-12-09T${hour}:00:00.000Z`) })}, 'handed_off', 1, ${NOW.getTime()})`,
      );
    }
    const runId = addReview("review-e", {
      trigger: "reply",
      createdAt: new Date("2026-12-09T05:00:00.000Z"),
    });

    expect(store.handOff(handOff(runId)).kind).toBe("created");
  });

  test("hands off a review that a person asked for by labeling again, after the limit was reached", () => {
    addOrigin();
    for (const [name, trigger, hour] of [
      ["a", "label", "01"],
      ["b", "fix", "02"],
      ["c", "fix", "03"],
    ] as const) {
      db.run(
        sql`INSERT INTO review_handoffs (run_id, outcome, finding_count, decided_at) VALUES (${addReview(`review-${name}`, { trigger, createdAt: new Date(`2026-12-09T${hour}:00:00.000Z`) })}, 'handed_off', 1, ${NOW.getTime()})`,
      );
    }
    const runId = addReview("review-d", {
      trigger: "relabel",
      createdAt: new Date("2026-12-09T04:00:00.000Z"),
    });

    expect(store.handOff(handOff(runId)).kind).toBe("created");
  });

  test("refuses a request that would hold more entries than the limit", () => {
    const runId = setUpRun();
    createSqliteChangeRequestRepository(db).add({
      id: "request-0",
      workItemId: "origin",
      originRunId: "run-origin",
      requestedAt: NOW,
      entries: [{ id: "typed", kind: "screen", body: "Fix it.", github: null }],
    });

    expect(store.handOff(handOff(runId, { maxEntries: 2 }))).toEqual({
      kind: "waiting",
    });
  });

  test("records nothing when the waiting request has no room", () => {
    const runId = setUpRun();
    createSqliteChangeRequestRepository(db).add({
      id: "request-0",
      workItemId: "origin",
      originRunId: "run-origin",
      requestedAt: NOW,
      entries: [{ id: "typed", kind: "screen", body: "Fix it.", github: null }],
    });

    store.handOff(handOff(runId, { maxEntries: 2 }));

    expect(store.findByRunId(runId)).toBeUndefined();
  });

  test.each(["running", "paused", "awaiting_input", "todo"])(
    "waits and records nothing while the origin is %s",
    (status) => {
      const runId = setUpRun();
      db.run(sql`UPDATE work_items SET status = ${status} WHERE id = 'origin'`);

      expect([store.handOff(handOff(runId)), store.findByRunId(runId)]).toEqual(
        [{ kind: "waiting" }, undefined],
      );
    },
  );

  test.each(["merge_checking", "done", "canceled", "failed"])(
    "refuses when the origin ended as %s",
    (status) => {
      const runId = setUpRun();
      db.run(sql`UPDATE work_items SET status = ${status} WHERE id = 'origin'`);

      expect(store.handOff(handOff(runId))).toEqual({
        kind: "refused",
        reason: "origin_not_in_review",
      });
    },
  );

  test("writes nothing when it refuses", () => {
    const runId = setUpRun();

    store.handOff(handOff(runId, { reviewedHeadSha: "b".repeat(40) }));

    expect(
      createSqliteChangeRequestRepository(db).findQueued("origin"),
    ).toBeUndefined();
  });

  test("writes the request and the decision together or not at all", () => {
    const runId = setUpRun();
    const broken = handOff(runId, {
      entries: [
        ...entries(1).map((entry) => ({
          ...entry,
          finding: { ...entry.finding, reviewRunId: runId },
        })),
        // 同じ ID の中身を、2回書く。主キーが断る。
        ...entries(1).map((entry) => ({
          ...entry,
          finding: { ...entry.finding, reviewRunId: runId },
        })),
      ],
    });

    expect(() => store.handOff(broken)).toThrow();
    expect([
      store.findByRunId(runId),
      createSqliteChangeRequestRepository(db).findQueued("origin"),
    ]).toEqual([undefined, undefined]);
  });
});

describe("listQueuedFindingRequests", () => {
  test("returns the waiting request of findings, with the pull request that was reviewed", () => {
    addOrigin();
    const runId = addReview("review-1");
    store.handOff(handOff(runId));

    expect(store.listQueuedFindingRequests()).toEqual([
      {
        requestId: "request-1",
        reviewItemId: "review-1",
        pullRequest: {
          id: "PR_1",
          number: 7,
          url: "https://github.com/acme/blog/pull/7",
          repository: "acme/blog",
        },
      },
    ]);
  });

  test("returns the request once, though it holds many findings", () => {
    addOrigin();
    store.handOff(handOff(addReview("review-1")));

    expect(store.listQueuedFindingRequests()).toHaveLength(1);
  });

  test("does not return a request that a person typed into", () => {
    addOrigin();
    store.handOff(handOff(addReview("review-1")));
    createSqliteChangeRequestRepository(db).appendToQueued(
      "origin",
      [{ id: "typed", kind: "screen", body: "Fix it.", github: null }],
      50,
    );

    expect(store.listQueuedFindingRequests()).toEqual([]);
  });

  test("does not return a request that already started", () => {
    addOrigin();
    store.handOff(handOff(addReview("review-1")));
    db.run(sql`UPDATE change_requests SET run_id = 'run-origin'`);

    expect(store.listQueuedFindingRequests()).toEqual([]);
  });

  test("does not return a request that was withdrawn", () => {
    addOrigin();
    store.handOff(handOff(addReview("review-1")));
    db.run(sql`UPDATE change_requests SET withdrawn_at = 1`);

    expect(store.listQueuedFindingRequests()).toEqual([]);
  });

  test("returns a request whose review run is gone, without the pull request", () => {
    addOrigin();
    store.handOff(handOff(addReview("review-1")));
    db.run(sql`UPDATE review_finding_handoffs SET review_run_id = NULL`);

    expect(store.listQueuedFindingRequests()).toEqual([
      { requestId: "request-1", reviewItemId: null, pullRequest: null },
    ]);
  });

  test("returns a request once, though some of its findings lost their review run", () => {
    addOrigin();
    store.handOff(handOff(addReview("review-1")));
    db.run(
      sql`UPDATE review_finding_handoffs SET review_run_id = NULL WHERE entry_id = 'entry-0'`,
    );

    expect(
      store.listQueuedFindingRequests().map((request) => request.requestId),
    ).toEqual(["request-1"]);
  });

  test("does not return a withdrawn request whose review run is gone", () => {
    addOrigin();
    store.handOff(handOff(addReview("review-1")));
    db.run(sql`UPDATE review_finding_handoffs SET review_run_id = NULL`);
    db.run(sql`UPDATE change_requests SET withdrawn_at = 1`);

    expect(store.listQueuedFindingRequests()).toEqual([]);
  });

  test("returns nothing when no request is waiting", () => {
    expect(store.listQueuedFindingRequests()).toEqual([]);
  });
});

describe("findByRunId and listByWorkItem", () => {
  test("has no decision before one is written", () => {
    const runId = addReview("review-1");

    expect(store.findByRunId(runId)).toBeUndefined();
  });

  test("lists the decisions of the runs of an item by the ID of the run", () => {
    const first = addReview("review-1", { attempt: 1 });
    const second = addReview("review-1", { attempt: 2 });
    store.refuse(first, "head_moved", 3, NOW);
    addReview("review-2");

    expect(store.listByWorkItem("review-1")).toEqual(
      new Map([
        [first, { outcome: "head_moved", findingCount: 3, decidedAt: NOW }],
      ]),
    );
    expect(store.findByRunId(second)).toBeUndefined();
  });

  test("throws for an outcome that the factory does not know", () => {
    const runId = addReview("review-1");
    db.run(
      sql`INSERT INTO review_handoffs (run_id, outcome, finding_count, decided_at) VALUES (${runId}, 'weird', 1, 1)`,
    );

    expect(() => store.findByRunId(runId)).toThrow(
      `Invalid review handoff row ${runId}: outcome invalid_value`,
    );
  });
});
