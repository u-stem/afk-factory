import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import { createAddGithubPullRequests } from "@/server/application/add-github-pull-requests";
import type {
  IntakeFailure,
  IntakeReadOutcome,
} from "@/server/application/github-intake-status";
import type { GithubIssues } from "@/server/application/ports/github-issues";
import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type {
  GithubReviewPullRequests,
  LabeledPullRequests,
} from "@/server/application/ports/github-review-pull-requests";
import type { GhFailure } from "@/server/domain/gh-failure";
import type { GithubActor } from "@/server/domain/github-comment";
import type { LabeledEvent } from "@/server/domain/issue-intake";
import type {
  GithubPullRequest,
  UnreadablePullRequest,
} from "@/server/domain/pull-request-intake";
import {
  REVIEW_OPEN_ITEM_LIMIT,
  type ReviewReport,
} from "@/server/domain/pull-request-review";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteFactorySettingsRepository } from "@/server/infrastructure/db/sqlite-factory-settings-repository";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqlitePullRequestIntakeStore } from "@/server/infrastructure/db/sqlite-pull-request-intake-store";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { stringifyReviewReport } from "@/server/infrastructure/review-report";
import { systemClock } from "@/server/infrastructure/system-clock";

const CREATED_AT = new Date("2026-12-01T00:00:00.000Z");
// 回を流す時刻。既定は、足すラベル(10時)の5分後。
const MINUTE_MS = 60_000;
const REPORT: ReviewReport = {
  outcome: "reviewed",
  stopReason: null,
  summary: "Done.",
  findings: [],
  unverified: [],
  checked: [],
  ciFailed: false,
  aspects: null,
  headSha: "a".repeat(40),
  mode: "read_only",
  executed: false,
  ranPrCode: null,
  previous: null,
  unstructured: false,
  truncated: false,
};
const HEAD = "a".repeat(40);
const ME = { kind: "user", id: "U_me" } as const;
const OTHER = { kind: "user", id: "U_other" } as const;

let db: AppDatabase;
let logs: string[];
let errors: unknown[];
let mayStart: number;
let ids: number;
let now: Date;

beforeEach(() => {
  now = new Date(Date.UTC(2026, 11, 9, 10, 5));
  db = openTestDatabase();
  logs = [];
  errors = [];
  mayStart = 0;
  ids = 0;
});

afterEach(() => {
  db.$client.close();
});

function at(hour: number): Date {
  return new Date(Date.UTC(2026, 11, 9, hour));
}

// ラベルを付けた出来事。ラベルは、付けた時刻から変わっていない。
function labeledEvent(
  label: string,
  time: Date,
  actor: GithubActor | null,
): LabeledEvent {
  return { kind: "labeled", label, at: time, actor, labelUpdatedAt: time };
}

function pullRequest(
  id: string,
  overrides: Partial<GithubPullRequest> = {},
): GithubPullRequest {
  return {
    readable: true,
    id,
    number: Number(id.replace(/\D/g, "")) || 1,
    url: `https://github.com/acme/blog/pull/${Number(id.replace(/\D/g, "")) || 1}`,
    state: "open",
    headSha: HEAD,
    labels: ["afk-agent"],
    events: [labeledEvent("afk-agent", at(10), ME)],
    ...overrides,
  };
}

function labeledPullRequests(
  pullRequests: readonly (GithubPullRequest | UnreadablePullRequest)[],
  overrides: Partial<LabeledPullRequests> = {},
): LabeledPullRequests {
  return {
    viewerId: "U_me",
    repository: { id: "R_1", fullName: "acme/blog" },
    labelExists: true,
    pullRequests,
    truncated: false,
    ...overrides,
  };
}

type Reading = Pick<GithubReviewPullRequests, "readLabeledPullRequests">;
type Labeling = Pick<GithubIssues, "createLabel">;

type Fake = {
  readonly github: Reading;
  readonly labels: Labeling;
  readonly reads: string[];
  readonly created: string[];
};

// 「リポジトリ|ラベル」ごとに、答えを決める。答えのない組を読むと、読めなかった答えにする。
function fake(
  answers: Record<string, GithubAnswer<LabeledPullRequests | null>>,
  labelOutcome: "created" | "exists" = "created",
): Fake {
  const reads: string[] = [];
  const created: string[] = [];
  return {
    reads,
    created,
    github: {
      readLabeledPullRequests: async (fullName, label) => {
        reads.push(`${fullName}|${label}`);
        return (
          answers[`${fullName}|${label}`] ?? {
            ok: false,
            failure: "gh_unexpected",
          }
        );
      },
    },
    labels: {
      createLabel: async (fullName, label) => {
        created.push(`${fullName}|${label}`);
        return { ok: true, outcome: labelOutcome };
      },
    },
  };
}

function ok(
  value: LabeledPullRequests | null,
): GithubAnswer<LabeledPullRequests | null> {
  return { ok: true, value };
}

function fail(failure: GhFailure): GithubAnswer<LabeledPullRequests | null> {
  return { ok: false, failure };
}

function addProduct(
  id: string,
  repositories: readonly { fullName: string; githubId: string | null }[],
  createdAt = CREATED_AT,
) {
  const products = createSqliteProductRepository(db, {
    clock: systemClock,
    entry: "api",
  });
  products.add({ id, name: `Name of ${id}`, createdAt, updatedAt: createdAt });
  for (const repository of repositories) {
    products.addRepository({
      id: `${id}-${repository.fullName}`,
      productId: id,
      fullName: repository.fullName,
      githubId: repository.githubId,
      createdAt,
    });
  }
}

function turnOn() {
  createSqliteFactorySettingsRepository(db, { clock: systemClock }).update(
    { pullRequestReview: true },
    "api",
  );
}

function round(
  parts: Pick<Fake, "github" | "labels">,
  store = createSqlitePullRequestIntakeStore(db),
) {
  return createAddGithubPullRequests({
    settings: createSqliteFactorySettingsRepository(db, { clock: systemClock }),
    products: createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    }),
    workItems: createSqliteWorkItemRepository(db),
    github: parts.github,
    labels: parts.labels,
    store,
    clock: { now: () => now },
    idGenerator: { generate: () => `item-${(ids += 1)}` },
    onMayStart: () => {
      mayStart += 1;
    },
    log: (message) => logs.push(message),
    onError: (error) => errors.push(error),
  });
}

function items(): unknown[][] {
  return db.values(
    sql`SELECT id, title, description, kind, status, source, product_id, repository FROM work_items ORDER BY number`,
  );
}

function records(): unknown[][] {
  return db.values(
    sql`SELECT github_node_id, disposition, decline_reason, triggered_at, work_item_id FROM github_pull_requests ORDER BY github_node_id`,
  );
}

function headsAtLabel(): unknown[][] {
  return db.values(
    sql`SELECT github_node_id, head_sha_at_label FROM github_pull_requests ORDER BY github_node_id`,
  );
}

const BLOG = { fullName: "acme/blog", githubId: "R_1" };

// PR から足した、終わっていない作業項目を、`count` 件置く。
function fill(count: number, source = "github_pull_request" as const) {
  const workItems = createSqliteWorkItemRepository(db);
  for (let n = 0; n < count; n += 1) {
    workItems.add({
      id: `old-${n}`,
      title: "Old",
      kind: "review",
      description: "",
      productId: null,
      repository: null,
      source,
      status: "todo",
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
    });
  }
}

describe("when the pull request review is off", () => {
  test("does not call GitHub", async () => {
    addProduct("p1", [BLOG]);
    const github = fake({});

    await round(github)();

    expect(github.reads).toEqual([]);
  });
});

describe("a trusted pull request", () => {
  test("becomes a review item of the product, with the pull request as its origin", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const github = fake({
      "acme/blog|afk-agent": ok(labeledPullRequests([pullRequest("PR_31")])),
    });

    await round(github)();

    expect(items()).toEqual([
      [
        "item-1",
        "acme/blog#31 のレビュー",
        "",
        "review",
        "todo",
        "github_pull_request",
        "p1",
        "acme/blog",
      ],
    ]);
  });

  test("keeps the head of the pull request that the label was applied to", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const github = fake({
      "acme/blog|afk-agent": ok(labeledPullRequests([pullRequest("PR_31")])),
    });

    await round(github)();

    expect(headsAtLabel()).toEqual([["PR_31", HEAD]]);
  });

  test("is recorded as added with the work item and the time of the label", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const github = fake({
      "acme/blog|afk-agent": ok(labeledPullRequests([pullRequest("PR_31")])),
    });

    await round(github)();

    expect(records()).toEqual([
      ["PR_31", "added", null, at(10).getTime(), "item-1"],
    ]);
  });

  test("keeps where the pull request is, as GitHub answered", async () => {
    turnOn();
    addProduct("p1", [{ fullName: "Acme/Blog", githubId: "R_1" }]);
    const github = fake({
      "Acme/Blog|afk-agent": ok(
        labeledPullRequests([pullRequest("PR_31")], {
          repository: { id: "R_1", fullName: "acme/blog" },
        }),
      ),
    });

    await round(github)();

    expect(
      db.values(
        sql`SELECT repository_full_name, repository_github_id, number, url FROM github_pull_requests`,
      ),
    ).toEqual([
      ["acme/blog", "R_1", 31, "https://github.com/acme/blog/pull/31"],
    ]);
  });

  test("asks for a start check", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const github = fake({
      "acme/blog|afk-agent": ok(labeledPullRequests([pullRequest("PR_31")])),
    });

    await round(github)();

    expect(mayStart).toBe(1);
  });

  test("does not ask for a start check when nothing was added", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const github = fake({ "acme/blog|afk-agent": ok(labeledPullRequests([])) });

    await round(github)();

    expect(mayStart).toBe(0);
  });

  test("is added once when the next round reads it again", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const github = fake({
      "acme/blog|afk-agent": ok(labeledPullRequests([pullRequest("PR_31")])),
    });
    const run = round(github);

    await run();
    await run();

    expect(items()).toHaveLength(1);
  });

  test("lines up the pull requests of one round in the order that the labels were put on", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const labeledAt = (id: string, hour: number) =>
      pullRequest(id, { events: [labeledEvent("afk-agent", at(hour), ME)] });
    // GitHub は、更新の新しい順に答える。
    const github = fake({
      "acme/blog|afk-agent": ok(
        labeledPullRequests([
          labeledAt("PR_33", 12),
          labeledAt("PR_32", 11),
          labeledAt("PR_31", 10),
        ]),
      ),
    });

    await round(github)();

    expect(
      db.values(sql`SELECT title FROM work_items ORDER BY position`),
    ).toEqual([
      ["acme/blog#31 のレビュー"],
      ["acme/blog#32 のレビュー"],
      ["acme/blog#33 のレビュー"],
    ]);
  });

  test("lines up a pull request of a later round after the ones already waiting", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const first = fake({
      "acme/blog|afk-agent": ok(
        labeledPullRequests([
          pullRequest("PR_32", {
            events: [labeledEvent("afk-agent", at(11), ME)],
          }),
        ]),
      ),
    });
    const second = fake({
      "acme/blog|afk-agent": ok(labeledPullRequests([pullRequest("PR_31")])),
    });

    await round(first)();
    await round(second)();

    expect(
      db.values(sql`SELECT title FROM work_items ORDER BY position`),
    ).toEqual([["acme/blog#32 のレビュー"], ["acme/blog#31 のレビュー"]]);
  });

  test("does not copy the body of the pull request into the item", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const github = fake({
      "acme/blog|afk-agent": ok(labeledPullRequests([pullRequest("PR_31")])),
    });

    await round(github)();

    expect(items().map((row) => row[2])).toEqual([""]);
  });

  test("is not added again when its work item was deleted for good", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const github = fake({
      "acme/blog|afk-agent": ok(labeledPullRequests([pullRequest("PR_31")])),
    });
    const run = round(github);
    await run();
    db.run(sql`UPDATE github_pull_requests SET work_item_id = NULL`);
    db.run(sql`DELETE FROM work_items`);

    await run();

    expect(items()).toEqual([]);
  });

  test("is added to a product that also has a label of its own, by that label", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    }).setIssueLabelPrefix("p1", "blog");
    const github = fake({
      "acme/blog|blog-agent": ok(
        labeledPullRequests([
          pullRequest("PR_31", {
            labels: ["blog-agent"],
            events: [labeledEvent("blog-agent", at(10), ME)],
          }),
        ]),
      ),
    });

    await round(github)();

    expect(items().map((row) => row[6])).toEqual(["p1"]);
  });
});

describe("routing", () => {
  test("reads each registered repository with the label of its product", async () => {
    turnOn();
    addProduct("p1", [BLOG, { fullName: "acme/shop", githubId: "R_2" }]);
    addProduct("p2", [{ fullName: "acme/news", githubId: "R_3" }]);
    createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    }).setIssueLabelPrefix("p2", "news");
    const github = fake({});

    await round(github)();

    expect(github.reads).toEqual([
      "acme/blog|afk-agent",
      "acme/shop|afk-agent",
      "acme/news|news-agent",
    ]);
  });

  test("reads nothing when no repository is registered", async () => {
    turnOn();
    const github = fake({});

    await round(github)();

    expect(github.reads).toEqual([]);
  });

  test("leaves the product and the repository undetermined when two products match", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    addProduct("p2", [BLOG], new Date("2026-12-02T00:00:00.000Z"));
    const github = fake({
      "acme/blog|afk-agent": ok(labeledPullRequests([pullRequest("PR_31")])),
    });

    await round(github)();

    expect(items().map((row) => row.slice(6))).toEqual([[null, null]]);
  });

  test("adds a pull request that carries the labels of two products once, in no product", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    addProduct("p2", [BLOG], new Date("2026-12-02T00:00:00.000Z"));
    createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    }).setIssueLabelPrefix("p2", "shop");
    const both = pullRequest("PR_31", {
      labels: ["afk-agent", "shop-agent"],
      events: [
        labeledEvent("afk-agent", at(10), ME),
        labeledEvent("shop-agent", at(11), ME),
      ],
    });
    const github = fake({
      "acme/blog|afk-agent": ok(labeledPullRequests([both])),
      "acme/blog|shop-agent": ok(labeledPullRequests([both])),
    });

    await round(github)();

    expect(items().map((row) => row.slice(6))).toEqual([[null, null]]);
  });

  test("skips a product whose prefix is broken and still reads the others", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    addProduct("p2", [{ fullName: "acme/news", githubId: "R_3" }]);
    db.run(sql`UPDATE products SET issue_label_prefix = 'Bad' WHERE id = 'p1'`);
    const github = fake({});

    await round(github)();

    expect({ reads: github.reads, logs }).toEqual({
      reads: ["acme/news|afk-agent"],
      logs: [
        "Skipped a product for the pull requests: Invalid product row p1: issueLabelPrefix invalid_value",
        "Skipped the pull requests of acme/news: could not read them (gh_unexpected)",
      ],
    });
  });

  test("does not write the line of a skipped product again while it is still skipped", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    db.run(sql`UPDATE products SET issue_label_prefix = 'Bad' WHERE id = 'p1'`);
    const run = round(fake({}));

    await run();
    await run();

    expect(
      logs.filter((line) => line.startsWith("Skipped a product")),
    ).toHaveLength(1);
  });

  test("writes the line of a product again when it was repaired and broke again", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const run = round(fake({}));
    db.run(sql`UPDATE products SET issue_label_prefix = 'Bad' WHERE id = 'p1'`);
    await run();
    db.run(sql`UPDATE products SET issue_label_prefix = NULL WHERE id = 'p1'`);
    await run();
    db.run(sql`UPDATE products SET issue_label_prefix = 'Bad' WHERE id = 'p1'`);

    await run();

    expect(
      logs.filter((line) => line.startsWith("Skipped a product")),
    ).toHaveLength(2);
  });
});

describe("a pull request that is declined", () => {
  const declined: readonly (readonly [
    string,
    Partial<GithubPullRequest>,
    string,
  ])[] = [
    [
      "labeled by another user",
      { events: [labeledEvent("afk-agent", at(10), OTHER)] },
      "labeled_by_other",
    ],
    [
      "labeled by a bot",
      { events: [labeledEvent("afk-agent", at(10), { kind: "other" })] },
      "labeled_by_other",
    ],
    ["whose label event was not read", { events: [] }, "unverifiable"],
    [
      "labeled by nobody known",
      { events: [labeledEvent("afk-agent", at(10), null)] },
      "unverifiable",
    ],
    ["that is not open", { state: "closed" }, "not_open"],
    ["without the label", { labels: ["bug"] }, "label_missing"],
  ];

  test.each(declined)(
    "is recorded with the reason when it is %s",
    async (_case, overrides, reason) => {
      turnOn();
      addProduct("p1", [BLOG]);
      const github = fake({
        "acme/blog|afk-agent": ok(
          labeledPullRequests([pullRequest("PR_31", overrides)]),
        ),
      });

      await round(github)();

      expect(
        db.values(
          sql`SELECT disposition, decline_reason, work_item_id FROM github_pull_requests`,
        ),
      ).toEqual([["declined", reason, null]]);
    },
  );

  test.each(declined)(
    "is not added when it is %s",
    async (_case, overrides) => {
      turnOn();
      addProduct("p1", [BLOG]);
      const github = fake({
        "acme/blog|afk-agent": ok(
          labeledPullRequests([pullRequest("PR_31", overrides)]),
        ),
      });

      await round(github)();

      expect(items()).toEqual([]);
    },
  );

  test("is recorded as unverifiable when its shape could not be read", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const broken: UnreadablePullRequest = {
      readable: false,
      id: "PR_31",
      number: 31,
      url: "https://github.com/acme/blog/pull/31",
    };
    const github = fake({
      "acme/blog|afk-agent": ok(labeledPullRequests([broken])),
    });

    await round(github)();

    expect(records()).toEqual([
      ["PR_31", "declined", "unverifiable", null, null],
    ]);
  });

  test("is logged with the reason, without the text", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const github = fake({
      "acme/blog|afk-agent": ok(
        labeledPullRequests([
          pullRequest("PR_31", {
            events: [labeledEvent("afk-agent", at(10), OTHER)],
          }),
        ]),
      ),
    });

    await round(github)();

    expect(logs).toEqual([
      "Declined the pull request acme/blog#31: labeled_by_other",
    ]);
  });

  test("is not judged again while the label stays as it was", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const github = fake({
      "acme/blog|afk-agent": ok(
        labeledPullRequests([
          pullRequest("PR_31", {
            events: [labeledEvent("afk-agent", at(10), OTHER)],
          }),
        ]),
      ),
    });
    const run = round(github);

    await run();
    await run();

    expect(logs).toHaveLength(1);
  });

  test("is judged again and added when the viewer puts the label on again", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    let current = pullRequest("PR_31", {
      events: [labeledEvent("afk-agent", at(10), OTHER)],
    });
    const github: Fake = {
      ...fake({}),
      github: {
        readLabeledPullRequests: async () => ok(labeledPullRequests([current])),
      },
    };
    const run = round(github);
    await run();
    current = pullRequest("PR_31", {
      events: [
        labeledEvent("afk-agent", at(10), OTHER),
        labeledEvent("afk-agent", at(11), ME),
      ],
    });

    await run();

    expect(records()).toEqual([
      ["PR_31", "added", null, at(11).getTime(), "item-1"],
    ]);
  });
});

describe("the cap on the review items from pull requests", () => {
  test("keeps a pull request out when the cap is reached", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    fill(REVIEW_OPEN_ITEM_LIMIT);
    const github = fake({
      "acme/blog|afk-agent": ok(labeledPullRequests([pullRequest("PR_31")])),
    });

    await round(github)();

    expect(items().map((row) => row[0])).not.toContain("item-1");
  });

  test("records nothing for a pull request that it keeps out", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    fill(REVIEW_OPEN_ITEM_LIMIT);
    const github = fake({
      "acme/blog|afk-agent": ok(labeledPullRequests([pullRequest("PR_31")])),
    });

    await round(github)();

    expect(records()).toEqual([]);
  });

  test("says in one line how many pull requests it left for a later round", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    fill(REVIEW_OPEN_ITEM_LIMIT);
    const github = fake({
      "acme/blog|afk-agent": ok(
        labeledPullRequests([pullRequest("PR_31"), pullRequest("PR_32")]),
      ),
    });

    await round(github)();

    expect(logs).toEqual([
      `Left 2 pull request(s) of acme/blog for a later round: ${REVIEW_OPEN_ITEM_LIMIT} review items from pull requests are not finished`,
    ]);
  });

  test("does not write the same line again for the same number", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    fill(REVIEW_OPEN_ITEM_LIMIT);
    const github = fake({
      "acme/blog|afk-agent": ok(labeledPullRequests([pullRequest("PR_31")])),
    });
    const run = round(github);

    await run();
    await run();

    expect(logs).toHaveLength(1);
  });

  test("writes the line again when the cap left nothing in between", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    fill(REVIEW_OPEN_ITEM_LIMIT);
    let pullRequests = [pullRequest("PR_31")];
    const github: Fake = {
      ...fake({}),
      github: {
        readLabeledPullRequests: async () =>
          ok(labeledPullRequests(pullRequests)),
      },
    };
    const run = round(github);
    await run();
    pullRequests = [];
    await run();
    pullRequests = [pullRequest("PR_31")];

    await run();

    expect(logs).toHaveLength(2);
  });

  test("counts only the work items from pull requests", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    fill(REVIEW_OPEN_ITEM_LIMIT, "github_pull_request");
    db.run(sql`UPDATE work_items SET source = 'github_issue'`);
    const github = fake({
      "acme/blog|afk-agent": ok(labeledPullRequests([pullRequest("PR_31")])),
    });

    await round(github)();

    expect(records()).toHaveLength(1);
  });

  test("still declines a pull request that cannot be trusted when the cap is reached", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    fill(REVIEW_OPEN_ITEM_LIMIT);
    const github = fake({
      "acme/blog|afk-agent": ok(
        labeledPullRequests([
          pullRequest("PR_31", {
            events: [labeledEvent("afk-agent", at(10), OTHER)],
          }),
        ]),
      ),
    });

    await round(github)();

    expect(records()).toEqual([
      ["PR_31", "declined", "labeled_by_other", at(10).getTime(), null],
    ]);
  });

  test("adds up to the cap in one round", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    fill(REVIEW_OPEN_ITEM_LIMIT - 1);
    const github = fake({
      "acme/blog|afk-agent": ok(
        labeledPullRequests([pullRequest("PR_31"), pullRequest("PR_32")]),
      ),
    });

    await round(github)();

    expect(records().map((row) => row[0])).toEqual(["PR_31"]);
  });

  test("follows a cap that was changed while the factory runs, and leaves the open items", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const settings = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });
    const run = round(
      fake({
        "acme/blog|afk-agent": ok(
          labeledPullRequests(
            ["PR_31", "PR_32", "PR_33"].map((id) => pullRequest(id)),
          ),
        ),
      }),
    );

    settings.update({ pullRequestOpenItemLimit: 2 }, "api");
    await run();
    const raised = records().length;
    settings.update({ pullRequestOpenItemLimit: 1 }, "api");
    await run();

    expect([raised, records().length]).toEqual([2, 2]);
  });
});

describe("a repository that is not the registered one", () => {
  test("is skipped when its GitHub ID differs from the registered one", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const github = fake({
      "acme/blog|afk-agent": ok(
        labeledPullRequests([pullRequest("PR_31")], {
          repository: { id: "R_other", fullName: "acme/blog" },
        }),
      ),
    });

    await round(github)();

    expect({ items: items(), logs }).toEqual({
      items: [],
      logs: [
        "Skipped the pull requests of acme/blog: the repository that answered is not the registered one",
      ],
    });
  });

  test("does not get its label created", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const github = fake({
      "acme/blog|afk-agent": ok(
        labeledPullRequests([], {
          labelExists: false,
          repository: { id: "R_other", fullName: "acme/blog" },
        }),
      ),
    });

    await round(github)();

    expect(github.created).toEqual([]);
  });

  test("is read when the registration has no GitHub ID", async () => {
    turnOn();
    addProduct("p1", [{ fullName: "acme/blog", githubId: null }]);
    const github = fake({
      "acme/blog|afk-agent": ok(labeledPullRequests([pullRequest("PR_31")])),
    });

    await round(github)();

    expect(items()).toHaveLength(1);
  });
});

describe("a repository that cannot be read", () => {
  test("is skipped, and the next repository is still read", async () => {
    turnOn();
    addProduct("p1", [BLOG, { fullName: "acme/shop", githubId: "R_2" }]);
    const github = fake({
      "acme/blog|afk-agent": fail("gh_network"),
      "acme/shop|afk-agent": ok(
        labeledPullRequests([pullRequest("PR_40")], {
          repository: { id: "R_2", fullName: "acme/shop" },
        }),
      ),
    });

    await round(github)();

    expect(records().map((row) => row[0])).toEqual(["PR_40"]);
  });

  test("is logged with the failure", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const github = fake({ "acme/blog|afk-agent": fail("gh_network") });

    await round(github)();

    expect(logs).toEqual([
      "Skipped the pull requests of acme/blog: could not read them (gh_network)",
    ]);
  });

  test("is logged once while the failure stays the same", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const run = round(fake({ "acme/blog|afk-agent": fail("gh_network") }));

    await run();
    await run();

    expect(logs).toHaveLength(1);
  });

  test("stops the round when the rate limit is reached", async () => {
    turnOn();
    addProduct("p1", [BLOG, { fullName: "acme/shop", githubId: "R_2" }]);
    const github = fake({ "acme/blog|afk-agent": fail("gh_rate_limited") });

    await round(github)();

    expect(github.reads).toEqual(["acme/blog|afk-agent"]);
  });

  test("is skipped when GitHub says that the repository is not readable", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const github = fake({ "acme/blog|afk-agent": ok(null) });

    await round(github)();

    expect(logs).toEqual([
      "Skipped the pull requests of acme/blog: the repository is not readable",
    ]);
  });

  test("does not stop the others when it throws", async () => {
    turnOn();
    addProduct("p1", [BLOG, { fullName: "acme/shop", githubId: "R_2" }]);
    const thrown = new Error("boom");
    const github: Fake = {
      ...fake({}),
      github: {
        readLabeledPullRequests: async (fullName) => {
          if (fullName === "acme/blog") throw thrown;
          return ok(
            labeledPullRequests([pullRequest("PR_40")], {
              repository: { id: "R_2", fullName: "acme/shop" },
            }),
          );
        },
      },
    };

    await round(github)();

    expect({ errors, records: records().map((row) => row[0]) }).toEqual({
      errors: [thrown],
      records: ["PR_40"],
    });
  });

  test("says once that the pull requests were not all read while it stays so", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const run = round(
      fake({
        "acme/blog|afk-agent": ok(labeledPullRequests([], { truncated: true })),
      }),
    );

    await run();
    await run();

    expect(logs).toHaveLength(1);
  });

  test("says again after the pull requests were all read in between", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const truncated = ok(labeledPullRequests([], { truncated: true }));
    const answers = {
      "acme/blog|afk-agent": truncated,
    };
    const github = fake(answers);
    const run = round(github);
    await run();
    answers["acme/blog|afk-agent"] = ok(labeledPullRequests([]));
    await run();
    answers["acme/blog|afk-agent"] = truncated;

    await run();

    expect(logs).toHaveLength(2);
  });

  test("says when the pull requests were not all read", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const github = fake({
      "acme/blog|afk-agent": ok(labeledPullRequests([], { truncated: true })),
    });

    await round(github)();

    expect(logs).toEqual([
      "Read only part of the pull requests of acme/blog: more pull requests carry the label afk-agent than one round reads",
    ]);
  });
});

describe("the label", () => {
  test("is created in a repository that lacks it", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const github = fake({
      "acme/blog|afk-agent": ok(
        labeledPullRequests([], { labelExists: false }),
      ),
    });

    await round(github)();

    expect(github.created).toEqual(["acme/blog|afk-agent"]);
  });

  test("is not created in a repository that has it", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const github = fake({ "acme/blog|afk-agent": ok(labeledPullRequests([])) });

    await round(github)();

    expect(github.created).toEqual([]);
  });

  test("is logged when it was created", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const github = fake({
      "acme/blog|afk-agent": ok(
        labeledPullRequests([], { labelExists: false }),
      ),
    });

    await round(github)();

    expect(logs).toEqual(["Created the label afk-agent in acme/blog"]);
  });

  test("is not logged when it already existed under another case", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const github = fake(
      {
        "acme/blog|afk-agent": ok(
          labeledPullRequests([], { labelExists: false }),
        ),
      },
      "exists",
    );

    await round(github)();

    expect(logs).toEqual([]);
  });

  test("does not stop the round when it cannot be created, and says so once", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const base = fake({
      "acme/blog|afk-agent": ok(
        labeledPullRequests([pullRequest("PR_31")], { labelExists: false }),
      ),
    });
    const github: Fake = {
      ...base,
      labels: {
        createLabel: async () => ({ ok: false, failure: "refused" }),
      },
    };
    const run = round(github);

    await run();
    await run();

    expect({ items: items().length, logs }).toEqual({
      items: 1,
      logs: [
        "Could not create the label afk-agent in acme/blog (refused)",
        "Added the pull request acme/blog#31 as a review item",
      ],
    });
  });

  test("is logged again when it was there in between", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    let labelExists = false;
    const github: Fake = {
      ...fake({}),
      github: {
        readLabeledPullRequests: async () =>
          ok(labeledPullRequests([], { labelExists })),
      },
      labels: {
        createLabel: async () => ({ ok: false, failure: "refused" }),
      },
    };
    const run = round(github);
    await run();
    labelExists = true;
    await run();
    labelExists = false;

    await run();

    expect(
      logs.filter((line) => line.startsWith("Could not create the label")),
    ).toHaveLength(2);
  });
});

describe("a pull request that was added while the round was running", () => {
  test("is not counted as added", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const github = fake({
      "acme/blog|afk-agent": ok(labeledPullRequests([pullRequest("PR_31")])),
    });
    const real = createSqlitePullRequestIntakeStore(db);
    const forgetful = { ...real, findRecords: () => new Map() };
    const run = round(github, forgetful);
    await run();

    await run();

    expect({ items: items().length, mayStart }).toEqual({
      items: 1,
      mayStart: 1,
    });
  });
});

describe("a round that is cut short", () => {
  test("adds nothing when the switch was turned off while GitHub was read", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const settings = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });
    const github: Fake = {
      ...fake({}),
      github: {
        readLabeledPullRequests: async () => {
          settings.update({ pullRequestReview: false }, "api");
          return ok(labeledPullRequests([pullRequest("PR_31")]));
        },
      },
    };

    await round(github)();

    expect(items()).toEqual([]);
  });

  test("does not create the label when the switch was turned off while GitHub was read", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const settings = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });
    const created: string[] = [];
    const github: Fake = {
      ...fake({}),
      github: {
        readLabeledPullRequests: async () => {
          settings.update({ pullRequestReview: false }, "api");
          return ok(labeledPullRequests([], { labelExists: false }));
        },
      },
      labels: {
        createLabel: async (fullName, label) => {
          created.push(`${fullName}|${label}`);
          return { ok: true, outcome: "created" };
        },
      },
    };

    await round(github)();

    expect(created).toEqual([]);
  });

  test("creates no more labels and adds nothing when the switch was turned off while a label was created", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    addProduct("p2", [BLOG], new Date("2026-12-02T00:00:00.000Z"));
    createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    }).setIssueLabelPrefix("p2", "shop");
    const settings = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });
    const created: string[] = [];
    const github: Fake = {
      ...fake({}),
      github: {
        readLabeledPullRequests: async () =>
          ok(
            labeledPullRequests([pullRequest("PR_31")], { labelExists: false }),
          ),
      },
      labels: {
        createLabel: async (fullName, label) => {
          created.push(`${fullName}|${label}`);
          settings.update({ pullRequestReview: false }, "api");
          return { ok: true, outcome: "created" };
        },
      },
    };

    await round(github)();

    expect({ created, items: items() }).toEqual({
      created: ["acme/blog|afk-agent"],
      items: [],
    });
  });

  test("leaves a pull request whose product disappeared for the next round", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const products = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    const github: Fake = {
      ...fake({}),
      github: {
        readLabeledPullRequests: async () => {
          products.markDeleted("p1", CREATED_AT);
          return ok(labeledPullRequests([pullRequest("PR_31")]));
        },
      },
    };

    await round(github)();

    expect({ records: records(), logs }).toEqual({
      records: [],
      logs: ["Skipped the pull request acme/blog#31: could not place it"],
    });
  });

  test("does not write the line of a pull request that still cannot be placed again", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const products = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    const github: Fake = {
      ...fake({}),
      github: {
        readLabeledPullRequests: async () => {
          products.markDeleted("p1", CREATED_AT);
          return ok(labeledPullRequests([pullRequest("PR_31")]));
        },
      },
    };
    const run = round(github);

    await run();
    await run();

    expect(
      logs.filter((line) => line.endsWith("could not place it")),
    ).toHaveLength(1);
  });
});

describe("a pull request that was added and then labeled again", () => {
  const MOVED = "b".repeat(40);

  // 最初の回で足し、PR の先頭と、ラベルを付けた時刻を替えて、2回目の回を流す。
  async function relabel(
    again: Partial<GithubPullRequest>,
  ): Promise<ReturnType<typeof headsAtLabel>> {
    turnOn();
    addProduct("p1", [BLOG]);
    await round(
      fake({
        "acme/blog|afk-agent": ok(labeledPullRequests([pullRequest("PR_31")])),
      }),
    )();
    // 付け直しは、12時に付いたとして、5分後に読む。
    now = new Date(at(12).getTime() + 5 * MINUTE_MS);
    await round(
      fake({
        "acme/blog|afk-agent": ok(
          labeledPullRequests([pullRequest("PR_31", again)]),
        ),
      }),
    )();
    return headsAtLabel();
  }

  test("takes the head of the time of the new label as the head that was agreed to", async () => {
    expect(
      await relabel({
        headSha: MOVED,
        events: [labeledEvent("afk-agent", at(12), ME)],
      }),
    ).toEqual([["PR_31", MOVED]]);
  });

  test("keeps the head when the label was not applied again", async () => {
    expect(await relabel({ headSha: MOVED })).toEqual([["PR_31", HEAD]]);
  });

  test("keeps the head when someone else applied the new label", async () => {
    expect(
      await relabel({
        headSha: MOVED,
        events: [labeledEvent("afk-agent", at(12), OTHER)],
      }),
    ).toEqual([["PR_31", HEAD]]);
  });

  test("adds no second work item", async () => {
    await relabel({ events: [labeledEvent("afk-agent", at(12), ME)] });

    expect(items()).toHaveLength(1);
  });

  test("keeps the record when the pull request cannot be read any more", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    await round(
      fake({
        "acme/blog|afk-agent": ok(labeledPullRequests([pullRequest("PR_31")])),
      }),
    )();
    const broken: UnreadablePullRequest = {
      readable: false,
      id: "PR_31",
      number: 31,
      url: "https://github.com/acme/blog/pull/31",
    };

    await round(
      fake({ "acme/blog|afk-agent": ok(labeledPullRequests([broken])) }),
    )();

    expect(headsAtLabel()).toEqual([["PR_31", HEAD]]);
  });
});

describe("the consent of a pull request", () => {
  async function first(overrides: Partial<GithubPullRequest> = {}) {
    turnOn();
    addProduct("p1", [BLOG]);
    await round(
      fake({
        "acme/blog|afk-agent": ok(
          labeledPullRequests([pullRequest("PR_31", overrides)]),
        ),
      }),
    )();
  }

  test("is kept when the pull request is read within 15 minutes after the label", async () => {
    now = new Date(at(10).getTime() + 15 * MINUTE_MS);

    await first();

    expect(headsAtLabel()).toEqual([["PR_31", HEAD]]);
  });

  test("is not given when the pull request is read later than that", async () => {
    now = new Date(at(10).getTime() + 15 * MINUTE_MS + 1);

    await first();

    expect(headsAtLabel()).toEqual([["PR_31", null]]);
  });

  test("is given again by a new label that is read in time", async () => {
    now = new Date(at(11).getTime());
    await first();
    now = new Date(at(12).getTime() + 5 * MINUTE_MS);

    await round(
      fake({
        "acme/blog|afk-agent": ok(
          labeledPullRequests([
            pullRequest("PR_31", {
              headSha: "b".repeat(40),
              events: [labeledEvent("afk-agent", at(12), ME)],
            }),
          ]),
        ),
      }),
    )();

    expect(headsAtLabel()).toEqual([["PR_31", "b".repeat(40)]]);
  });

  test("is not renewed by a later label that another person applied", async () => {
    const both = {
      labels: ["afk-agent", "blog-agent"],
      headSha: "b".repeat(40),
      events: [
        labeledEvent("afk-agent", at(10), ME),
        labeledEvent("blog-agent", at(12), OTHER),
      ],
    };
    turnOn();
    addProduct("p1", [BLOG]);
    addProduct("p2", [BLOG]);
    db.run(
      sql`UPDATE products SET issue_label_prefix = 'blog' WHERE id = 'p2'`,
    );
    const answers = fake({
      "acme/blog|afk-agent": ok(labeledPullRequests([pullRequest("PR_31")])),
      "acme/blog|blog-agent": ok(labeledPullRequests([])),
    });
    await round(answers)();
    now = new Date(at(12).getTime() + 5 * MINUTE_MS);

    await round(
      fake({
        "acme/blog|afk-agent": ok(
          labeledPullRequests([pullRequest("PR_31", both)]),
        ),
        "acme/blog|blog-agent": ok(labeledPullRequests([])),
      }),
    )();

    expect(headsAtLabel()).toEqual([["PR_31", HEAD]]);
  });

  // 2回目の回で、12時に付け直されたラベルを読む。
  function labeledAgain(): ReturnType<typeof round> {
    return round(
      fake({
        "acme/blog|afk-agent": ok(
          labeledPullRequests([
            pullRequest("PR_31", {
              headSha: "b".repeat(40),
              events: [labeledEvent("afk-agent", at(12), ME)],
            }),
          ]),
        ),
      }),
    );
  }

  test.each(["in_review", "running", "paused"] as const)(
    "is left alone, and said once, while the review item is %s",
    async (status) => {
      await first();
      db.run(sql`UPDATE work_items SET status = ${status}`);
      now = new Date(at(12).getTime() + 5 * MINUTE_MS);
      const again = labeledAgain();
      logs.length = 0;

      await again();
      await again();

      expect([
        headsAtLabel(),
        logs.filter((l) => l.includes("Kept the new label")),
      ]).toEqual([
        [["PR_31", HEAD]],
        [
          "Kept the new label of the pull request acme/blog#31: its review is running, and a re-review starts after it",
        ],
      ]);
    },
  );

  test("writes the time of the label while the review item is running, so that it is not taken again", async () => {
    await first();
    db.run(sql`UPDATE work_items SET status = 'running'`);
    now = new Date(at(12).getTime() + 5 * MINUTE_MS);

    await labeledAgain()();

    expect(
      db.values(sql`SELECT triggered_at FROM github_pull_requests`),
    ).toEqual([[at(12).getTime()]]);
  });

  test("starts a re-review after the review that was running reports", async () => {
    await first();
    db.run(sql`UPDATE work_items SET status = 'running'`);
    now = new Date(at(12).getTime() + 5 * MINUTE_MS);
    const again = labeledAgain();
    await again();
    db.run(sql`UPDATE work_items SET status = 'reported'`);
    mayStart = 0;
    logs.length = 0;

    await again();

    expect({
      status: db.values(sql`SELECT status FROM work_items`),
      head: headsAtLabel(),
      trigger: db.values(
        sql`SELECT rereview_trigger FROM github_pull_requests`,
      ),
      mayStart,
      logs,
    }).toEqual({
      status: [["todo"]],
      head: [["PR_31", "b".repeat(40)]],
      trigger: [["relabel"]],
      mayStart: 1,
      logs: [
        "Started a re-review of the pull request acme/blog#31: the label was added again while its review was running",
      ],
    });
  });

  test("waits for the post of the finished review when the posting is on", async () => {
    await first();
    createSqliteFactorySettingsRepository(db, { clock: systemClock }).update(
      { pullRequestReviewPosting: true },
      "api",
    );
    db.run(sql`UPDATE work_items SET status = 'running'`);
    now = new Date(at(12).getTime() + 5 * MINUTE_MS);
    const again = labeledAgain();
    await again();
    db.run(
      sql`INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, started_at, active_ms, cost_usd, review_report)
          SELECT 'run-1', id, 1, 'acme/blog', 'chore/afk-1', 'preparing', 0, 'succeeded', 0, 0, 0, ${stringifyReviewReport(REPORT)} FROM work_items`,
    );
    db.run(
      sql`INSERT INTO pull_request_reviews (id, run_id, github_node_id, head_sha, viewer_login, config_sha, mode, trigger, draft_policy, executed, created_at) VALUES ('review-1', 'run-1', 'PR_31', ${HEAD}, 'me', ${HEAD}, 'read_only', 'label', 'others', 0, 0)`,
    );
    db.run(sql`UPDATE work_items SET status = 'reported'`);

    await again();

    expect(db.values(sql`SELECT status FROM work_items`)).toEqual([
      ["reported"],
    ]);
  });

  test("does not start the re-review while the review is still running", async () => {
    await first();
    db.run(sql`UPDATE work_items SET status = 'running'`);
    now = new Date(at(12).getTime() + 5 * MINUTE_MS);
    const again = labeledAgain();
    await again();

    await again();

    expect(db.values(sql`SELECT status FROM work_items`)).toEqual([
      ["running"],
    ]);
  });

  test("starts a re-review when the label is applied again to a reported item", async () => {
    await first();
    db.run(sql`UPDATE work_items SET status = 'reported'`);
    now = new Date(at(12).getTime() + 5 * MINUTE_MS);
    mayStart = 0;
    logs.length = 0;

    await labeledAgain()();

    expect({
      status: db.values(sql`SELECT status FROM work_items`),
      head: headsAtLabel(),
      trigger: db.values(
        sql`SELECT rereview_trigger FROM github_pull_requests`,
      ),
      reason: db.values(sql`SELECT reason FROM work_item_status_changes`),
      mayStart,
      logs,
    }).toEqual({
      status: [["todo"]],
      head: [["PR_31", "b".repeat(40)]],
      trigger: [["relabel"]],
      reason: [["rereview"]],
      mayStart: 1,
      logs: [
        "Started a re-review of the pull request acme/blog#31: the label was added again",
      ],
    });
  });

  test("starts a re-review only once for one new label", async () => {
    await first();
    db.run(sql`UPDATE work_items SET status = 'reported'`);
    now = new Date(at(12).getTime() + 5 * MINUTE_MS);
    const again = labeledAgain();
    await again();
    db.run(sql`UPDATE work_items SET status = 'reported'`);

    await again();

    expect(db.values(sql`SELECT status FROM work_items`)).toEqual([
      ["reported"],
    ]);
  });

  test("adds a new item for a pull request whose review item is done", async () => {
    await first();
    db.run(sql`UPDATE work_items SET status = 'done'`);
    now = new Date(at(12).getTime() + 5 * MINUTE_MS);
    mayStart = 0;
    logs.length = 0;

    await labeledAgain()();

    expect({
      items: db.values(sql`SELECT id, status FROM work_items ORDER BY number`),
      tied: db.values(sql`SELECT work_item_id FROM github_pull_requests`),
      mayStart,
      logs,
    }).toEqual({
      items: [
        ["item-1", "done"],
        ["item-2", "todo"],
      ],
      tied: [["item-2"]],
      mayStart: 1,
      logs: ["Added the pull request acme/blog#31 as a review item again"],
    });
  });

  test("adds a new item for a pull request whose review item is deleted", async () => {
    await first();
    db.run(sql`UPDATE work_items SET deleted_at = 1`);
    now = new Date(at(12).getTime() + 5 * MINUTE_MS);

    await labeledAgain()();

    expect(
      db.values(sql`SELECT work_item_id FROM github_pull_requests`),
    ).toEqual([["item-2"]]);
  });

  test("gives the new item the head of the new label as its consent", async () => {
    await first();
    db.run(sql`UPDATE work_items SET status = 'done'`);
    now = new Date(at(12).getTime() + 5 * MINUTE_MS);

    await labeledAgain()();

    expect(headsAtLabel()).toEqual([["PR_31", "b".repeat(40)]]);
  });

  test("leaves the new item for a later round while the open review items are at the limit", async () => {
    await first();
    db.run(sql`UPDATE work_items SET status = 'done'`);
    fill(REVIEW_OPEN_ITEM_LIMIT);
    now = new Date(at(12).getTime() + 5 * MINUTE_MS);
    logs.length = 0;

    await labeledAgain()();

    expect({
      tied: db.values(sql`SELECT work_item_id FROM github_pull_requests`),
      logs,
    }).toEqual({
      tied: [["item-1"]],
      logs: [
        `Left 1 pull request(s) of acme/blog for a later round: ${REVIEW_OPEN_ITEM_LIMIT} review items from pull requests are not finished`,
      ],
    });
  });

  test("does not add the new item when the product disappeared", async () => {
    await first();
    db.run(sql`UPDATE work_items SET status = 'done'`);
    now = new Date(at(12).getTime() + 5 * MINUTE_MS);
    logs.length = 0;
    const products = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    // 読んでいる間に、プロダクトが消える。
    const github: Fake = {
      ...fake({}),
      github: {
        readLabeledPullRequests: async () => {
          products.markDeleted("p1", CREATED_AT);
          return ok(
            labeledPullRequests([
              pullRequest("PR_31", {
                headSha: "b".repeat(40),
                events: [labeledEvent("afk-agent", at(12), ME)],
              }),
            ]),
          );
        },
      },
    };

    await round(github)();

    expect({
      tied: db.values(sql`SELECT work_item_id FROM github_pull_requests`),
      logs,
    }).toEqual({
      tied: [["item-1"]],
      logs: ["Skipped the pull request acme/blog#31: could not place it"],
    });
  });

  test.each(["todo", "on_hold", "failed", "canceled"] as const)(
    "is renewed while the review item is %s",
    async (status) => {
      await first();
      db.run(sql`UPDATE work_items SET status = ${status}`);
      now = new Date(at(12).getTime() + 5 * MINUTE_MS);

      await round(
        fake({
          "acme/blog|afk-agent": ok(
            labeledPullRequests([
              pullRequest("PR_31", {
                headSha: "b".repeat(40),
                events: [labeledEvent("afk-agent", at(12), ME)],
              }),
            ]),
          ),
        }),
      )();

      expect(headsAtLabel()).toEqual([["PR_31", "b".repeat(40)]]);
    },
  );
});

describe("the log of an unreadable repository with two labels", () => {
  test("is said once while the second label stays unreadable", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    addProduct("p2", [BLOG]);
    db.run(
      sql`UPDATE products SET issue_label_prefix = 'blog' WHERE id = 'p2'`,
    );
    const run = round(
      fake({
        "acme/blog|afk-agent": ok(labeledPullRequests([])),
        "acme/blog|blog-agent": fail("gh_network"),
      }),
    );

    await run();
    await run();

    expect(logs).toHaveLength(1);
  });
});

const READ: IntakeReadOutcome = { kind: "read", failures: [] };

function failedWith(...failures: IntakeFailure[]): IntakeReadOutcome {
  return { kind: "read", failures };
}

function repositoryFailure(
  name: string,
  reason: IntakeFailure["reason"],
): IntakeFailure {
  return { target: "repository", name, reason };
}

describe("the outcome of a round", () => {
  test("is off when the pull request review is off", async () => {
    addProduct("p1", [BLOG]);

    expect(await round(fake({}))()).toEqual({ kind: "off" });
  });

  test("is off when the switch was turned off while GitHub was read", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const settings = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });
    const github: Fake = {
      ...fake({}),
      github: {
        readLabeledPullRequests: async () => {
          settings.update({ pullRequestReview: false }, "api");
          return ok(labeledPullRequests([pullRequest("PR_31")]));
        },
      },
    };

    expect(await round(github)()).toEqual({ kind: "off" });
  });

  test("is off when the switch was turned off while a label was created", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const settings = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });
    const github: Fake = {
      ...fake({}),
      github: {
        readLabeledPullRequests: async () =>
          ok(labeledPullRequests([], { labelExists: false })),
      },
      labels: {
        createLabel: async () => {
          settings.update({ pullRequestReview: false }, "api");
          return { ok: true, outcome: "created" };
        },
      },
    };

    expect(await round(github)()).toEqual({ kind: "off" });
  });

  test("is read when every repository was read", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const github = fake({
      "acme/blog|afk-agent": ok(labeledPullRequests([pullRequest("PR_40")])),
    });

    expect(await round(github)()).toEqual(READ);
  });

  test("is failed when a repository could not be read", async () => {
    turnOn();
    addProduct("p1", [BLOG]);

    expect(
      await round(fake({ "acme/blog|afk-agent": fail("gh_network") }))(),
    ).toEqual(failedWith(repositoryFailure("acme/blog", "gh_network")));
  });

  test("is failed when GitHub says that the repository is not readable", async () => {
    turnOn();
    addProduct("p1", [BLOG]);

    expect(await round(fake({ "acme/blog|afk-agent": ok(null) }))()).toEqual(
      failedWith(repositoryFailure("acme/blog", "repository_unreadable")),
    );
  });

  test("is failed when another repository answered", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const github = fake({
      "acme/blog|afk-agent": ok(
        labeledPullRequests([], {
          repository: { id: "R_other", fullName: "acme/blog" },
        }),
      ),
    });

    expect(await round(github)()).toEqual(
      failedWith(repositoryFailure("acme/blog", "other_repository")),
    );
  });

  test("is failed when a repository threw", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    const github: Fake = {
      ...fake({}),
      github: {
        readLabeledPullRequests: async () => {
          throw new Error("boom");
        },
      },
    };

    expect(await round(github)()).toEqual(
      failedWith(repositoryFailure("acme/blog", "unexpected_error")),
    );
  });

  test("is failed when the prefix of a product is broken, and names the product", async () => {
    turnOn();
    addProduct("p1", [BLOG]);
    addProduct("p2", [{ fullName: "acme/news", githubId: "R_3" }]);
    db.run(sql`UPDATE products SET issue_label_prefix = 'Bad' WHERE id = 'p1'`);
    const github = fake({
      "acme/news|afk-agent": ok(
        labeledPullRequests([], {
          repository: { id: "R_3", fullName: "acme/news" },
        }),
      ),
    });

    expect(await round(github)()).toEqual(
      failedWith({
        target: "product",
        name: "Name of p1",
        reason: "label_prefix_invalid",
      }),
    );
  });

  test("names the repositories left unread after the rate limit", async () => {
    turnOn();
    addProduct("p1", [
      BLOG,
      { fullName: "acme/news", githubId: "R_3" },
      { fullName: "acme/shop", githubId: "R_2" },
    ]);
    const github = fake({ "acme/blog|afk-agent": fail("gh_rate_limited") });

    expect(await round(github)()).toEqual(
      failedWith(
        repositoryFailure("acme/blog", "gh_rate_limited"),
        repositoryFailure("acme/news", "not_reached"),
        repositoryFailure("acme/shop", "not_reached"),
      ),
    );
  });
});
