import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { costBreakdownRows } from "@/cli/lib/run-cost-text";
import { autoResumeReadyAtMs } from "@/server/application/paused-runs";
import { readIssueLeftover } from "@/server/application/read-issue-leftover";
import { screenshotsPath } from "@/server/application/run-paths";
import { progressOf } from "@/server/domain/away";
import { judgeFindingFix } from "@/server/domain/finding-fix-status";
import { documentApproved } from "@/server/domain/gate-document";
import { resumeOrder } from "@/server/domain/next-work-item";
import { costBreakdownOf } from "@/server/domain/run-cost";
import {
  effortsOfLaunches,
  hasModelMismatch,
  modelsOfLaunches,
} from "@/server/domain/run-launch";
import {
  WORK_ITEM_KINDS,
  WORK_ITEM_STATUSES,
  type WorkItemStatus,
} from "@/server/domain/work-item";
import { imageMediaTypeOf } from "@/server/domain/work-item-image";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import { createSqliteAwayHistory } from "@/server/infrastructure/db/sqlite-away-history";
import { createSqliteAwayPeriodRepository } from "@/server/infrastructure/db/sqlite-away-period-repository";
import { createSqliteChangeRequestRepository } from "@/server/infrastructure/db/sqlite-change-request-repository";
import { createSqliteDesignMockupRepository } from "@/server/infrastructure/db/sqlite-design-mockup-repository";
import { createSqliteFactorySettingsRepository } from "@/server/infrastructure/db/sqlite-factory-settings-repository";
import { createSqliteFindingFixStore } from "@/server/infrastructure/db/sqlite-finding-fix-store";
import { createSqliteFixRereviewStore } from "@/server/infrastructure/db/sqlite-fix-rereview-store";
import { createSqliteInputRequestRepository } from "@/server/infrastructure/db/sqlite-input-request-repository";
import { createSqliteIssueIntakeStore } from "@/server/infrastructure/db/sqlite-issue-intake-store";
import { createSqliteIssueLeftoverStore } from "@/server/infrastructure/db/sqlite-issue-leftover-store";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteRunDesignRepository } from "@/server/infrastructure/db/sqlite-run-design-repository";
import { createSqliteRunLaunchRepository } from "@/server/infrastructure/db/sqlite-run-launch-repository";
import { createSqliteRunRecordingRepository } from "@/server/infrastructure/db/sqlite-run-recording-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteRunScreenshotsRepository } from "@/server/infrastructure/db/sqlite-run-screenshots-repository";
import { createSqliteWorkItemImageRepository } from "@/server/infrastructure/db/sqlite-work-item-image-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { createSqliteWorkItemSplitRepository } from "@/server/infrastructure/db/sqlite-work-item-split-repository";
import { createRecordingFiles } from "@/server/infrastructure/recording-files";
import { createScreenshotFiles } from "@/server/infrastructure/screenshot-files";
import { systemClock } from "@/server/infrastructure/system-clock";
import { modelAndEffortText } from "@/shared/effort-text";

import { FIX_WAITING_REVIEW_KEY } from "./finding-fix-wait";
import { buildShowcase, type Showcase } from "./showcase";
import { SKIPPED_REREVIEW_PULL_REQUEST } from "./skipped-rereview";

// 全体を並行して流すと、1つの作り直しが数秒かかる。余裕を持って待つ。
const TEST_TIMEOUT_MS = 60_000;

const NOW = new Date("2026-12-19T03:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

// 見本に入れない状態。進行中の実行は、サーバーが起動のときに一時停止にするので、起動の後に書く(`docs/development/preview.md`)。
const STATUSES_WITHOUT_SHOWCASE: readonly WorkItemStatus[] = ["running"];

let root: string;
let showcase: Showcase;
let buildMs: number;
let db: AppDatabase;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "afk-showcase-test-"));
  const startedAt = performance.now();
  showcase = await buildShowcase(root, NOW);
  buildMs = performance.now() - startedAt;
  db = openDatabase(showcase.places.databasePath, { backup: false });
}, TEST_TIMEOUT_MS);

afterAll(async () => {
  db.$client.close();
  await rm(root, { recursive: true, force: true });
});

function allItems() {
  const items = createSqliteWorkItemRepository(db);
  return [
    ...items.listUnfinished(),
    ...items.listFinished({ limit: 1000, productId: undefined }),
  ];
}

describe("buildShowcase", () => {
  test("finishes within seconds", () => {
    expect(buildMs).toBeLessThan(10_000);
  });

  test("adds the three products", () => {
    const products = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });

    expect(products.list().map((product) => product.name)).toEqual([
      "afktory",
      "ブログ",
      "ストア",
    ]);
  });

  test.each(
    WORK_ITEM_STATUSES.filter(
      (status) => !STATUSES_WITHOUT_SHOWCASE.includes(status),
    ),
  )("has a work item in the state %s", (status) => {
    expect(allItems().some((item) => item.status === status)).toBe(true);
  });

  test.each(WORK_ITEM_KINDS)("has a work item of the kind %s", (kind) => {
    expect(allItems().some((item) => item.kind === kind)).toBe(true);
  });

  test("has items that wait for their start time, listed in another order than their times", () => {
    const waiting = allItems().filter(
      (item) => item.status === "todo" && item.startAfter !== null,
    );
    const times = waiting.map((item) => item.startAfter?.getTime() ?? 0);

    expect(Math.min(...times)).toBeGreaterThan(NOW.getTime());
    expect(times).not.toEqual(times.toSorted((a, b) => a - b));
  });

  test("has an item on hold with a start time", () => {
    expect(
      allItems().some(
        (item) => item.status === "on_hold" && item.startAfter !== null,
      ),
    ).toBe(true);
  });

  test.each([
    ["leftover-open", "open", true, "listed"],
    ["leftover-closing", "closing", false, "listed"],
    ["leftover-close-failed", "close_failed", true, "listed"],
    ["leftover-other-repository", "open", false, "listed"],
    ["leftover-unknown", "open", true, "unknown"],
  ] as const)(
    "has %s, an issue left after the merge in the state %s",
    (key, state, closable, omissions) => {
      const target = createSqliteIssueLeftoverStore(db).findTarget(
        showcase.ids.items[key] ?? "",
      );
      if (target === undefined) throw new Error(`No leftover issue: ${key}`);

      const leftover = readIssueLeftover(target, {
        runs: createSqliteRunRepository(db),
        workItems: createSqliteWorkItemRepository(db),
        products: createSqliteProductRepository(db, {
          clock: systemClock,
          entry: "api",
        }),
        issues: createSqliteIssueIntakeStore(db, (message) => {
          throw new Error(message);
        }),
        splits: createSqliteWorkItemSplitRepository(db),
      });

      expect(leftover?.state).toBe(state);
      expect(leftover?.closable).toBe(closable);
      expect(leftover?.omissions.kind).toBe(omissions);
    },
  );

  test.each(["awaiting-children-1", "split-canceled-1", "split-trashed-1"])(
    "has the design of %s, which was split, approved as the screen shows it",
    (key) => {
      const design = createSqliteRunDesignRepository(db).findByRun(
        showcase.ids.runs[key] ?? "",
      );

      expect(design !== undefined && documentApproved(design)).toBe(true);
    },
  );

  test("keeps auto-run off", () => {
    const settings = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    expect(settings.get().autoRun).toBe(false);
  });

  test("has a review that was finished without a re-review, and that the user may ask for again", () => {
    expect(
      createSqliteFixRereviewStore(db).findSkipped(
        showcase.ids.items["review-nits-fixed"] ?? "",
      ),
    ).toMatchObject({
      currentReview: true,
      pullRequestEnded: false,
      fixRun: { pushedSha: SKIPPED_REREVIEW_PULL_REQUEST.headSha },
    });
  });

  test("has a review to read whose findings are being fixed", () => {
    const review = allItems().find(
      (item) => item.id === showcase.ids.items[FIX_WAITING_REVIEW_KEY],
    );
    const entries = createSqliteFindingFixStore(db).listByReviewRun(
      showcase.ids.runs[`${FIX_WAITING_REVIEW_KEY}-1`] ?? "",
    );

    expect(review?.status).toBe("reported");
    expect(judgeFindingFix(entries.map((entry) => entry.facts))).toMatchObject({
      status: "fixing",
      phase: "running",
    });
  });

  test("adds the run log files of the screens that read them", () => {
    const logged = ["review-1", "failed-1", "awaiting-input-1", "revised-1"];

    expect(
      logged.filter(
        (key) =>
          !existsSync(
            join(
              showcase.places.dataDir,
              "runs",
              showcase.ids.runs[key] ?? "",
              "agent.jsonl",
            ),
          ),
      ),
    ).toEqual([]);
  });

  test(
    "keeps the ids the same when it builds again",
    async () => {
      const other = await mkdtemp(join(tmpdir(), "afk-showcase-test-"));
      try {
        const again = await buildShowcase(other, NOW);

        expect(again.ids).toEqual(showcase.ids);
      } finally {
        await rm(other, { recursive: true, force: true });
      }
    },
    TEST_TIMEOUT_MS,
  );

  test("holds a run on a workflow change that the clone in the data dir shows", () => {
    const held = createSqliteRunRepository(db)
      .listPaused()
      .find((run) => run.pauseReason === "ci_files_changed");
    const changed = Bun.spawnSync(
      [
        "git",
        `--git-dir=${join(showcase.places.dataDir, "repos", "acme", "blog-worker.git")}`,
        "diff",
        "--name-only",
        held?.startSha ?? "",
        held?.heldSha ?? "",
      ],
      { env: { PATH: process.env.PATH ?? "" } },
    );

    expect(changed.stdout.toString().trim().split("\n")).toEqual([
      ".github/workflows/ci.yml",
      ".github/workflows/preview.yml",
    ]);
  });

  test("writes nothing the startup purge would remove", () => {
    const old = db.$client
      .query("SELECT count(*) AS count FROM work_items WHERE deleted_at <= ?")
      .get(NOW.getTime() - 30 * DAY_MS);

    expect(old).toEqual({ count: 0 });
  });
});

describe("the paths of the showcase", () => {
  test("point at ids that exist", () => {
    const known = new Set([
      ...Object.values(showcase.ids.items),
      ...Object.values(showcase.ids.products),
    ]);
    const unknown = showcase.paths.filter(({ path }) => {
      const id = /^\/(?:items|products)\/([^/?]+)/.exec(path)?.[1];
      return id !== undefined && !known.has(id);
    });

    expect(unknown).toEqual([]);
  });

  test("open the runs tab of every item", () => {
    const missing = Object.keys(showcase.ids.items).filter(
      (key) =>
        !showcase.paths.some(
          ({ template }) => template === `/items/:${key}/runs`,
        ),
    );

    expect(missing).toEqual([]);
  });

  test("skip the log tab of the items that have no runs", () => {
    const runs = createSqliteRunRepository(db);
    const extra = Object.entries(showcase.ids.items).filter(
      ([key, id]) =>
        runs.countByWorkItem(id) === 0 &&
        showcase.paths.some(
          ({ template }) => template === `/items/:${key}/log`,
        ),
    );

    expect(extra).toEqual([]);
  });

  test("have no duplicates", () => {
    const paths = showcase.paths.map(({ path }) => path);

    expect(new Set(paths).size).toBe(paths.length);
  });
});

describe("the work the server could start from the showcase", () => {
  test("has no run in progress", () => {
    expect(createSqliteRunRepository(db).findRunning()).toBeUndefined();
  });

  test("has no change request in the queue", () => {
    expect(createSqliteChangeRequestRepository(db).listQueued()).toEqual([]);
  });

  test("has no answered stop waiting for its continuation", () => {
    expect(createSqliteInputRequestRepository(db).listAnswered()).toEqual([]);
  });

  test("has no paused run asking to resume", () => {
    const requested = createSqliteRunRepository(db)
      .listPaused()
      .filter((run) => run.resumeRequestedAt !== null);

    expect(requested).toEqual([]);
  });

  test("has at most one paused run for each item", () => {
    const items = createSqliteRunRepository(db)
      .listPaused()
      .map((run) => run.workItemId);

    expect(items.length - new Set(items).size).toBe(0);
  });

  test("picks no run to resume", () => {
    const settings = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    }).get();
    const paused = createSqliteRunRepository(db).listPaused();

    expect(
      resumeOrder(
        paused.map((run) => ({
          runId: run.id,
          requestedAtMs: run.resumeRequestedAt?.getTime() ?? null,
          autoResumeAtMs: autoResumeReadyAtMs(run, NOW),
        })),
        settings.autoRun,
        NOW.getTime(),
      ),
    ).toEqual([]);
  });
});

describe("the finished away of the showcase", () => {
  function awayRepository() {
    return createSqliteAwayPeriodRepository(db, {
      entry: "api",
      onUnreadable: (message) => {
        throw new Error(message);
      },
    });
  }

  function awayHistory() {
    return createSqliteAwayHistory(db, {
      onUnreadable: (message) => {
        throw new Error(message);
      },
    });
  }

  function lastAway() {
    const away = awayRepository().findLastEnded();
    if (away === undefined)
      throw new Error("The showcase has no finished away");
    return away;
  }

  test("is the only away, and it is not open", () => {
    expect(awayRepository().findOpen()).toBeUndefined();
  });

  test("keeps the turns of a pull request that needs care, a revised one, a question and a failure, in that order", () => {
    const keys = ["review", "revised", "awaiting-input", "failed"];

    expect(lastAway().end.turns.map((turn) => turn.workItemId)).toEqual(
      keys.map((key) => showcase.ids.items[key] ?? ""),
    );
  });

  test("has six items that moved forward inside the range of its history", () => {
    const away = lastAway();
    const changes = awayHistory().statusChanges(
      away.firstChangeId,
      away.end.lastChangeId,
    );

    expect(progressOf(changes)).toHaveLength(6);
  });

  test("has a task that was added from an audit proposal while it lasted", () => {
    const away = lastAway();

    expect(
      awayHistory().auditItemCount(
        "audit_proposal",
        away.startedAt,
        away.end.endedAt,
      ),
    ).toBe(1);
  });

  test("starts and ends on different versions, so the summary tells the update", () => {
    const away = lastAway();

    expect(away.startTag).not.toBe(away.end.endTag);
  });

  test("lasted 2 hours and 41 minutes", () => {
    const away = lastAway();

    expect(away.end.endedAt.getTime() - away.startedAt.getTime()).toBe(
      161 * 60 * 1000,
    );
  });
});

describe("the showcase of the launches", () => {
  // 回の見出しの下の行(`modelAndEffortText`)が書き分ける、終わった実行の状態。
  test.each([
    [
      "review",
      "review-1",
      "モデル claude-opus-5-6、claude-haiku-5-5 · effort medium（指定なし）",
    ],
    [
      "failed",
      "failed-1",
      "モデル claude-opus-5-6 · effort high、medium（指定は high）",
    ],
    [
      "failed",
      "failed-2",
      "モデル claude-opus-5-6 · effort high（指定した値。実際の値の記録なし）",
    ],
    ["setup", "setup-1", "モデル claude-sonnet-5-6 · effort 指定なし"],
    ["merged", "merged-1", "モデル claude-opus-5-6 · effort high"],
    [
      "closed",
      "closed-1",
      "モデル claude-sonnet-5-6（指定と違うモデル） · effort medium（指定は high）",
    ],
  ])("has the launches of %s, run %s", (item, run, text) => {
    const launches =
      createSqliteRunLaunchRepository(db)
        .listByWorkItem(showcase.ids.items[item] ?? "")
        .get(showcase.ids.runs[run] ?? "") ?? [];

    expect(
      modelAndEffortText({
        models: modelsOfLaunches(launches),
        modelMismatch: hasModelMismatch(launches),
        efforts: effortsOfLaunches(launches, false),
      }),
    ).toBe(text);
  });

  test("has a succeeded run whose breakdown has a mixed step, a step without a record and a cost that is not recorded", () => {
    const runId = showcase.ids.runs["review-1"] ?? "";
    const launches =
      createSqliteRunLaunchRepository(db)
        .listByWorkItem(showcase.ids.items["review"] ?? "")
        .get(runId) ?? [];
    const breakdown = costBreakdownOf(launches, {
      costUsd: createSqliteRunRepository(db).findById(runId)?.costUsd ?? 0,
      running: false,
    });

    expect(
      breakdown === null
        ? []
        : costBreakdownRows(breakdown, "feature").map(({ step, cost }) => [
            step,
            cost,
          ]),
    ).toEqual([
      ["実装", "$2.60"],
      ["実装", "$2.30"],
      ["実装", "$0.30"],
      ["直し", "$0.35"],
      ["PR 前のレビュー", "$0.25"],
      ["本文の確認", "記録なし"],
      ["内訳の記録なし", "$0.22"],
    ]);
  });
});

describe("the showcase of the images of work items", () => {
  const images = () => createSqliteWorkItemImageRepository(db);

  test("has an item with images in two shapes and a record of failures", () => {
    const id = showcase.ids.items["with-images"] ?? "";
    const listed = images().list(id);

    expect(listed).toHaveLength(2);
    expect(
      listed.map((image) => {
        const data = images().find(id, image.id)?.data;
        return data === undefined ? undefined : imageMediaTypeOf(data);
      }),
    ).toEqual(["image/png", "image/png"]);
    expect(images().listFailures(id)).toEqual([
      { reason: "not_attachment", count: 1 },
      { reason: "too_large", count: 1 },
    ]);
  });

  test("has an item that took in none of its images", () => {
    const id = showcase.ids.items["images-failed"] ?? "";

    expect(images().list(id)).toEqual([]);
    expect(images().listFailures(id)).toEqual([
      { reason: "fetch_failed", count: 2 },
    ]);
  });
});

describe("the showcase of the screenshots", () => {
  const recordOf = (key: string) =>
    createSqliteRunScreenshotsRepository(db).findByRun(
      showcase.ids.runs[key] ?? "",
    );

  test("has every result, and the mockups that a person did not approve, of a parent and that are gone", () => {
    const mockups = createSqliteDesignMockupRepository(db);
    const found = [
      "screened-1",
      "screened-2",
      "screened-3",
      "awaiting-children-child-2-1",
      "screened-orphan-1",
    ].map((key) => {
      const record = recordOf(key);
      const mockupRunId = record?.mockupRunId ?? "";
      const owner = Object.entries(showcase.ids.runs).find(
        ([, id]) => id === mockupRunId,
      )?.[0];
      return [
        record?.state === "finished" ? record.outcome : undefined,
        record?.mockupApproved,
        owner,
        mockups.findByRun(mockupRunId)?.outcome,
      ];
    });

    expect(found).toEqual([
      ["not_captured", true, "screened-1", "drawn"],
      ["partial", false, "screened-2", "drawn"],
      ["captured", true, "screened-3", "drawn"],
      ["captured", true, "awaiting-children-1", "drawn"],
      ["captured", true, undefined, undefined],
    ]);
  });

  test("has pull requests that no other item has", () => {
    const runs = createSqliteRunRepository(db);
    const pullRequestsOf = (key: string) =>
      runs
        .listByWorkItem(showcase.ids.items[key] ?? "")
        .flatMap(({ prUrl }) => (prUrl === null ? [] : [prUrl]));
    const screened = ["screened", "screened-orphan"];
    const others = new Set(
      Object.keys(showcase.ids.items)
        .filter((key) => !screened.includes(key))
        .flatMap(pullRequestsOf),
    );
    const own = screened.flatMap(pullRequestsOf);

    expect(own.length).toBeGreaterThan(0);
    expect(own.filter((url) => others.has(url))).toEqual([]);
  });

  test("puts the images that the API returns in the folder of the run", async () => {
    const files = createScreenshotFiles();
    const folder = screenshotsPath(
      { runs: join(showcase.places.dataDir, "runs") },
      showcase.ids.runs["screened-2"] ?? "",
    );

    const usable = await Promise.all(
      ["1-wide.png", "1-narrow.png", "2-wide.png", "2-narrow.png"].map(
        async (name) => (await files.readImage(folder, name)) !== undefined,
      ),
    );

    expect(usable).toEqual([true, true, true, false]);
  });
});

describe("the showcase of the screen recordings", () => {
  function recordingOf(key: string) {
    return createSqliteRunRecordingRepository(db).findByRun(
      showcase.ids.runs[key] ?? "",
    );
  }

  test("has a run without a video and a run with one", () => {
    expect([
      recordingOf("recorded-1"),
      recordingOf("recorded-2"),
    ]).toMatchObject([
      { outcome: "not_recorded", reason: "command_failed" },
      { outcome: "recorded" },
    ]);
  });

  test("puts a video that the API returns in the folder of the run", async () => {
    const video = await createRecordingFiles().open(
      join(
        showcase.places.dataDir,
        "runs",
        showcase.ids.runs["recorded-2"] ?? "",
        "recording.webm",
      ),
    );

    // EBML の先頭の印。
    expect(
      new Uint8Array(await new Response(video).arrayBuffer()).slice(0, 4),
    ).toEqual(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]));
  });
});
