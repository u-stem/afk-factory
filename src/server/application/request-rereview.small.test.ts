import { describe, expect, test } from "bun:test";

import type { SkippedRereview } from "@/server/application/ports/fix-rereview-store";
import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type { PullRequestSnapshot } from "@/server/application/ports/github-review-pull-requests";
import type { PullRequestStatus } from "@/server/application/ports/pull-request-host";
import {
  createRequestRereview,
  type RequestRereview,
} from "@/server/application/request-rereview";
import type { ConflictResolution } from "@/server/domain/conflict-resolution-chain";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";
import type { WorkItem } from "@/server/domain/work-item";

const NOW = new Date("2026-12-22T09:00:00.000Z");
const PUSHED = "b".repeat(40);
const MOVED = "c".repeat(40);

const ITEM: WorkItem = {
  id: "review",
  source: "github_pull_request",
  number: 1,
  title: "acme/blog#7 のレビュー",
  kind: "review",
  description: "",
  productId: "p1",
  effectiveProductId: "p1",
  repository: null,
  position: 0,
  status: "done",
  createdAt: NOW,
  updatedAt: NOW,
};

const SKIPPED: SkippedRereview = {
  reviewRunId: "run-review",
  reviewItemId: "review",
  currentReview: true,
  pullRequest: {
    id: "PR_1",
    repository: "acme/blog",
    number: 7,
    url: "https://github.com/acme/blog/pull/7",
  },
  fixRun: { id: "run-fix", pushedSha: PUSHED },
  pullRequestEnded: false,
};

const LABELED: PullRequestSnapshot["events"][number] = {
  kind: "labeled",
  label: "afk-agent",
  at: new Date("2026-12-09T09:00:00.000Z"),
  actor: { kind: "user", id: "U_me" },
  labelUpdatedAt: new Date("2026-12-01T00:00:00.000Z"),
};

function snapshot(
  overrides: Partial<PullRequestSnapshot> = {},
): PullRequestSnapshot {
  return {
    viewerId: "U_me",
    viewerLogin: "me",
    id: "PR_1",
    state: "open",
    authorId: "U_me",
    isCrossRepository: false,
    headSha: PUSHED,
    baseRefName: "main",
    repositoryId: "R_1",
    repositoryName: "acme/blog",
    bodyEditedByOther: false,
    titleEditedByOther: false,
    labels: ["afk-agent"],
    events: [LABELED],
    ...overrides,
  };
}

const OPEN: Extract<PullRequestStatus, { state: "open" }> = {
  state: "open",
  mergeable: "mergeable",
  baseRefName: "main",
  headSha: PUSHED,
  approved: false,
  autoMerge: false,
};

type Refusal = Extract<
  Awaited<ReturnType<RequestRereview>>,
  { readonly ok: false }
>["reason"];

type World = {
  item: WorkItem | undefined;
  settings: FactorySettings;
  /** 次の1回だけ返す設定。すぐ戻された設定を、まねる。 */
  settingsOnce: FactorySettings | undefined;
  skipped: SkippedRereview | undefined;
  answer: GithubAnswer<PullRequestSnapshot | null>;
  status: PullRequestStatus | undefined;
  /** PR の、衝突の解消だけの実行の記録。 */
  resolutions: readonly ConflictResolution[];
  /** 衝突の解消の記録を読むときの例外。なければ undefined。 */
  resolutionsFailure: Error | undefined;
  /** 書き込みの答え。 */
  written: "started" | "already" | "item_moved";
  /** PR を読む間に呼ぶ。待つ間に記録が変わったことを、まねる。 */
  duringRead: () => void;
  reads: number;
  readonly restarts: unknown[];
  mayStart: number;
  readonly logs: string[];
};

// どの条件も満たす世界。テストが1つずつ外す。
function setUp(change: (world: World) => void = () => {}) {
  const world: World = {
    item: ITEM,
    settings: {
      ...DEFAULT_FACTORY_SETTINGS,
      pullRequestReview: true,
      reviewFindingFix: true,
    },
    settingsOnce: undefined,
    skipped: SKIPPED,
    answer: { ok: true, value: snapshot() },
    status: OPEN,
    resolutions: [],
    resolutionsFailure: undefined,
    written: "started",
    duringRead: () => {},
    reads: 0,
    restarts: [],
    mayStart: 0,
    logs: [],
  };
  change(world);
  const request = createRequestRereview({
    settings: {
      get: () => {
        const settings = world.settingsOnce ?? world.settings;
        world.settingsOnce = undefined;
        return settings;
      },
    },
    store: {
      findSkipped: () => world.skipped,
      restart: (input) => {
        world.restarts.push(input);
        // 本物の保存先と同じく、始めた後は、省いた記録として見つからない。
        world.skipped = undefined;
        return world.written;
      },
    },
    workItems: { findById: () => world.item },
    runs: {
      listConflictResolutions: () => {
        if (world.resolutionsFailure !== undefined) {
          throw world.resolutionsFailure;
        }
        return world.resolutions;
      },
    },
    products: {
      listIntakeProducts: () => ({
        products: [
          {
            id: "p1",
            name: "Blog",
            issueLabelPrefix: null,
            repositories: [],
          },
        ],
        unreadable: [],
      }),
    },
    github: {
      readPullRequest: async () => {
        world.reads += 1;
        world.duringRead();
        return world.answer;
      },
    },
    pullRequests: { state: async () => world.status },
    clock: { now: () => NOW },
    onMayStart: () => {
      world.mayStart += 1;
    },
    log: (message) => world.logs.push(message),
  });
  return { world, request };
}

describe("asking for the re-review that was skipped", () => {
  test("starts when only a conflict resolution moved the head after the fix", async () => {
    const { request } = setUp((world) => {
      world.answer = { ok: true, value: snapshot({ headSha: MOVED }) };
      world.resolutions = [
        { headSha: SKIPPED.fixRun.pushedSha, pushedSha: MOVED },
      ];
    });

    expect(await request("review")).toEqual({ ok: true });
  });

  test("starts the re-review after the fix, and prompts the check to start", async () => {
    const { world, request } = setUp();

    const result = await request("review");

    expect({
      result,
      restarts: world.restarts,
      mayStart: world.mayStart,
      logs: world.logs,
    }).toEqual({
      result: { ok: true },
      restarts: [
        {
          reviewRunId: "run-review",
          fixRunId: "run-fix",
          reviewItemId: "review",
          pullRequestId: "PR_1",
          at: NOW,
        },
      ],
      mayStart: 1,
      logs: [
        "Started a re-review of the pull request acme/blog#7 that a person asked for after it was skipped",
      ],
    });
  });

  test("starts only one re-review when it is asked for twice at once", async () => {
    const { world, request } = setUp();

    const results = await Promise.all([request("review"), request("review")]);

    expect({ results, restarts: world.restarts.length }).toEqual({
      results: [{ ok: true }, { ok: false, reason: "not_rereviewable" }],
      restarts: 1,
    });
  });
});

describe("refusing the re-review that was skipped", () => {
  test("fails without starting when the records of the conflict resolutions cannot be read", async () => {
    const { world, request } = setUp((world) => {
      world.resolutionsFailure = new Error("the records are broken");
    });

    const failure = await request("review").catch((error: unknown) => error);

    expect([failure, world.restarts, world.mayStart]).toEqual([
      new Error("the records are broken"),
      [],
      0,
    ]);
  });

  // 記録だけで断る理由。GitHub には問い合わせない。
  test.each<[string, Refusal, (world: World) => void]>([
    ["the item is gone", "not_found", (world) => (world.item = undefined)],
    [
      "the item was not finished by skipping the re-review",
      "not_rereviewable",
      (world) => (world.skipped = undefined),
    ],
    [
      "another review took its place",
      "not_rereviewable",
      (world) => (world.skipped = { ...SKIPPED, currentReview: false }),
    ],
    [
      "the review of pull requests is off",
      "rereview_settings_off",
      (world) =>
        (world.settings = { ...world.settings, pullRequestReview: false }),
    ],
    [
      "the fix of findings is off",
      "rereview_settings_off",
      (world) =>
        (world.settings = { ...world.settings, reviewFindingFix: false }),
    ],
  ])("does not read GitHub when %s", async (_case, reason, change) => {
    const { world, request } = setUp(change);

    const result = await request("review");

    expect({
      result,
      reads: world.reads,
      restarts: world.restarts,
    }).toEqual({ result: { ok: false, reason }, reads: 0, restarts: [] });
  });

  // GitHub を読んで断る理由。
  test.each<[string, Refusal, (world: World) => void]>([
    [
      "the pull request could not be read",
      "read_failed",
      (world) => (world.answer = { ok: false, failure: "gh_network" }),
    ],
    [
      "the state of the pull request could not be read",
      "read_failed",
      (world) => (world.status = undefined),
    ],
    [
      "GitHub returns no pull request",
      "pull_request_not_open",
      (world) => (world.answer = { ok: true, value: null }),
    ],
    [
      "the pull request is merged",
      "pull_request_not_open",
      (world) =>
        (world.answer = { ok: true, value: snapshot({ state: "merged" }) }),
    ],
    [
      "the head moved",
      "head_moved",
      (world) =>
        (world.answer = { ok: true, value: snapshot({ headSha: MOVED }) }),
    ],
    [
      "the pull request is approved",
      "pull_request_approved",
      (world) => (world.status = { ...OPEN, approved: true }),
    ],
    [
      "the pull request merges by itself",
      "auto_merge_enabled",
      (world) => (world.status = { ...OPEN, autoMerge: true }),
    ],
    [
      "the label is gone",
      "label_missing",
      (world) =>
        (world.answer = {
          ok: true,
          value: snapshot({ labels: [], events: [] }),
        }),
    ],
    [
      "another person put the label on",
      "label_not_yours",
      (world) =>
        (world.answer = {
          ok: true,
          value: snapshot({
            events: [{ ...LABELED, actor: { kind: "user", id: "U_other" } }],
          }),
        }),
    ],
    [
      "nobody can tell who put the label on",
      "label_unverified",
      (world) => (world.answer = { ok: true, value: snapshot({ events: [] }) }),
    ],
  ])("writes nothing when %s", async (_case, reason, change) => {
    const { world, request } = setUp(change);

    const result = await request("review");

    expect({
      result,
      restarts: world.restarts,
      mayStart: world.mayStart,
    }).toEqual({ result: { ok: false, reason }, restarts: [], mayStart: 0 });
  });

  // 読む間に変わった記録で断る理由。
  test.each<[string, Refusal, (world: World) => void]>([
    [
      "the review was turned off",
      "rereview_settings_off",
      (world) => {
        world.settings = { ...world.settings, pullRequestReview: false };
      },
    ],
    [
      "the review was turned off and on again",
      "rereview_settings_off",
      (world) => {
        world.settingsOnce = { ...world.settings, pullRequestReview: false };
      },
    ],
    [
      "the item was deleted",
      "not_found",
      (world) => {
        world.item = undefined;
      },
    ],
    [
      "a new review took its place",
      "not_rereviewable",
      (world) => {
        world.skipped = { ...SKIPPED, currentReview: false };
      },
    ],
  ])(
    "writes nothing when %s during the read",
    async (_case, reason, change) => {
      const { world, request } = setUp();
      world.duringRead = () => change(world);

      const result = await request("review");

      expect({ result, restarts: world.restarts }).toEqual({
        result: { ok: false, reason },
        restarts: [],
      });
    },
  );

  test("does not prompt the check to start when the write was refused", async () => {
    const { world, request } = setUp((current) => {
      current.written = "item_moved";
    });

    const result = await request("review");

    expect({ result, mayStart: world.mayStart, logs: world.logs }).toEqual({
      result: { ok: false, reason: "not_rereviewable" },
      mayStart: 0,
      logs: [],
    });
  });
});
