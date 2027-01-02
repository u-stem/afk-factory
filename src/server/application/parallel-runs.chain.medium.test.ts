import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import type { FoundRepository } from "@/server/application/ports/github-repositories";
import type { RepoConfig } from "@/server/application/ports/repo-config";
import { createRepositoryConfigs } from "@/server/application/repository-configs";
import { createRunControl } from "@/server/application/run-control";
import { createStartBlocks } from "@/server/application/start-blocks";
import { createStartNextWorkItem } from "@/server/application/start-next-work-item";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteChangeRequestRepository } from "@/server/infrastructure/db/sqlite-change-request-repository";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqlitePullRequestIntakeStore } from "@/server/infrastructure/db/sqlite-pull-request-intake-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { createSqliteWorkItemSplitRepository } from "@/server/infrastructure/db/sqlite-work-item-split-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { systemClock } from "@/server/infrastructure/system-clock";

// 本物の保存先(SQLite)で、同時に2つ進める設定のまま、小さな待ち行列を、着手の確かめから実行の終わりまで通す。
// 待ち行列は、実装 A(acme/web)、A が作る PR のレビュー R、同じリポジトリの2つ目の実装 B、別のリポジトリの実装 C の順である。
// 実行の中身(エージェント)は、本物が要るので、終わりをテストが決める偽にする。
// 着手の確かめが、同じリポジトリの書き込みと、同じ PR のレビューと書き込みを重ねずに、枠を埋めていくことを確かめる。

const AT = new Date("2026-12-04T09:00:00.000Z");
const NOW = new Date("2026-12-10T09:00:00.000Z");
const PR_URL = "https://github.com/acme/web/pull/7";

const CONFIG: RepoConfig = {
  setup: [],
  checks: [{ name: "test", run: "bun test" }],
  prTemplate: null,
  protectedPaths: [],
  workflowChanges: "hold",
};

const GITHUB_IDS: Readonly<Record<string, string>> = {
  "acme/web": "R_web",
  "acme/api": "R_api",
};

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

function repositoryAnswer(fullName: string): {
  ok: true;
  value: FoundRepository;
} {
  return {
    ok: true,
    value: {
      viewerLogin: "kumo-labs",
      repository: {
        githubId: GITHUB_IDS[fullName] ?? "R_unknown",
        fullName,
        isPrivate: false,
        isArchived: false,
        permission: "WRITE",
        owner: { kind: "organization", login: "acme", viewerIsMember: true },
      },
    },
  };
}

// 製品 p1 に、2つのリポジトリと、A、R、B、C の順のタスクを足す。
// `thirdWriter` なら、C の後に、acme/web の3つ目の実装 D も足す。
function fill(thirdWriter: boolean) {
  const products = createSqliteProductRepository(db, {
    clock: systemClock,
    entry: "api",
  });
  products.add({ id: "p1", name: "Blog", createdAt: AT, updatedAt: AT });
  for (const fullName of Object.keys(GITHUB_IDS)) {
    products.addRepository({
      id: `row-${fullName}`,
      productId: "p1",
      fullName,
      githubId: GITHUB_IDS[fullName] ?? null,
      createdAt: AT,
    });
  }
  const items = createSqliteWorkItemRepository(db);
  const base = {
    source: "ui",
    // パターンの判断は済んでいる。判断を待つタスクは、着手しないため。
    patternJudgedAt: AT,
    description: "",
    productId: "p1",
    status: "todo",
    createdAt: AT,
    updatedAt: AT,
  } as const;
  items.add({
    ...base,
    id: "item-a",
    title: "A",
    kind: "feature",
    repository: "acme/web",
  });
  // A が作る PR(番号 7)を読むレビューのタスク。
  createSqlitePullRequestIntakeStore(db).addItem({
    item: {
      id: "item-r",
      title: "acme/web#7 のレビュー",
      kind: "review",
      description: "",
      productId: "p1",
      repository: "acme/web",
      source: "github_pull_request",
      status: "todo",
      createdAt: AT,
      updatedAt: AT,
    },
    pullRequest: {
      id: "PR_7",
      repository: "acme/web",
      repositoryId: "R_web",
      number: 7,
      url: PR_URL,
    },
    triggeredAt: AT,
    headSha: "c".repeat(40),
    at: AT,
  });
  items.add({
    ...base,
    id: "item-b",
    title: "B",
    kind: "feature",
    repository: "acme/web",
  });
  items.add({
    ...base,
    id: "item-c",
    title: "C",
    kind: "feature",
    repository: "acme/api",
  });
  if (thirdWriter) {
    items.add({
      ...base,
      id: "item-d",
      title: "D",
      kind: "feature",
      repository: "acme/web",
    });
  }
  return products;
}

function build(settings: Partial<FactorySettings>, thirdWriter = false) {
  const products = fill(thirdWriter);
  const blocks = createStartBlocks();
  const runs = createSqliteRunRepository(db);
  const items = createSqliteWorkItemRepository(db);
  const control = createRunControl();
  let current: FactorySettings = {
    ...DEFAULT_FACTORY_SETTINGS,
    autoRun: true,
    ...settings,
  };
  // 始めた順に並べた、タスクの ID と、終わりを待つ約束。
  const started: string[] = [];
  const endings = new Map<string, () => void>();
  let nextId = 0;
  const startNext = createStartNextWorkItem({
    splits: createSqliteWorkItemSplitRepository(db),
    settings: { get: () => current },
    runs,
    workItems: items,
    changeRequests: createSqliteChangeRequestRepository(db),
    inputRequests: { listAnswered: () => [], countUnanswered: () => 0 },
    products,
    pullRequests: createSqlitePullRequestIntakeStore(db),
    usesDocker: () => false,
    docker: {
      refresh: async () => undefined,
      problem: () => null,
      dismiss: () => undefined,
    },
    sandboxes: { sharedByOf: () => null },
    status: {
      login: async () => ({ loggedIn: true, expiresAt: null }),
      lastRateLimit: () => null,
    },
    git: { branchTaken: async () => false },
    ghLogin: { check: async () => true },
    codexLogin: { check: async () => "logged_in" },
    leakScanner: { available: async () => true },
    checkRepository: async (_productId, fullName) => ({
      kind: "allowed",
      fullName,
      githubId: GITHUB_IDS[fullName] ?? "R_unknown",
    }),
    github: { findByName: async (fullName) => repositoryAnswer(fullName) },
    configs: createRepositoryConfigs({
      git: {
        sync: async () => ({ ok: true, defaultBranch: "main", sha: "a" }),
        readFile: async () => "config",
      },
      parseRepoConfig: () => ({ kind: "present", config: CONFIG }),
      clock: { now: () => NOW },
      onError: () => undefined,
    }),
    checkConfigs: async () => undefined,
    extensionChecks: {
      beginRound: () => ({
        check: async () => {
          throw new Error("no extension repository is linked");
        },
      }),
    },
    checkExtensions: async () => undefined,
    blocks,
    reviewCiWait: {
      waits: async () => false,
      settle: () => undefined,
      keepOnly: () => undefined,
    },
    hold: { active: () => false },
    update: {
      reserveAutomatic: () => false,
      canReserveAutomatic: () => false,
    },
    patternJudging: { isJudging: () => false },
    findingHolds: { labelOf: () => "present" },
    reviewHold: () => false,
    state: { record: () => undefined },
    clock: { now: () => NOW },
    ids: {
      generate: () => {
        nextId += 1;
        return `run-new-${nextId}`;
      },
    },
    control,
    runWorkItem: (runId) => {
      const flow = control.begin(runId);
      const run = runs.findById(runId);
      if (run === undefined) throw new Error(`no run ${runId}`);
      started.push(run.workItemId);
      // A は、始めてすぐ PR を作ったものとする。レビューのタスクが読む PR である。
      if (run.workItemId === "item-a") {
        runs.update(runId, { prNumber: 7, prUrl: PR_URL });
      }
      return new Promise<void>((resolve) => {
        endings.set(run.workItemId, () => {
          flow.end();
          resolve();
        });
      });
    },
    onRunSettled: () => undefined,
    onError: (error) => {
      throw error;
    },
  });
  // 実行を成功で終え、タスクを確認待ちか、レビューの結果待ちへ移す。
  const finish = (itemId: string) => {
    const run = runs.listRunning().find((found) => found.workItemId === itemId);
    if (run === undefined) throw new Error(`${itemId} is not running`);
    items.setStatus(
      itemId,
      "running",
      itemId === "item-r" ? "reported" : "in_review",
      {
        at: NOW,
        actor: "factory",
        reason: itemId === "item-r" ? "reported" : "pr_created",
        runId: run.id,
        run: { result: "succeeded", finishedAt: NOW },
      },
    );
    endings.get(itemId)?.();
  };
  // 着手の確かめを、始められなくなるまで流し、始めたタスクの ID を順に返す。
  const fillSlots = async () => {
    const order: string[] = [];
    for (;;) {
      const result = await startNext();
      if (!("started" in result)) return order;
      order.push(result.started);
    }
  };
  // 設定を、利用者が画面で変えたものとして、次の着手の確かめから使わせる。
  const change = (changes: Partial<FactorySettings>) => {
    current = { ...current, ...changes };
  };
  // 動いている実行のタスクの ID を、始めた順に返す。
  const running = () =>
    started.filter((itemId) =>
      runs.listRunning().some((run) => run.workItemId === itemId),
    );
  return { fillSlots, finish, change, running, started, blocks };
}

describe("a small queue through two slots", () => {
  test("starts the implementation and the one in another repository first", async () => {
    const world = build({ parallelRuns: 2 });

    expect(await world.fillSlots()).toEqual(["item-a", "item-c"]);
  });

  test("starts the review of the pull request once its writer ended", async () => {
    const world = build({ parallelRuns: 2 });
    await world.fillSlots();
    world.finish("item-a");

    expect(await world.fillSlots()).toEqual(["item-r"]);
  });

  test("starts the second implementation of the repository once no other implementation goes there", async () => {
    const world = build({ parallelRuns: 2 });
    await world.fillSlots();
    world.finish("item-a");
    await world.fillSlots();
    world.finish("item-c");

    expect(await world.fillSlots()).toEqual(["item-b"]);
  });

  test("keeps the second implementation waiting while the first one goes", async () => {
    const world = build({ parallelRuns: 2 });
    await world.fillSlots();
    world.finish("item-c");

    expect(await world.fillSlots()).toEqual([]);
  });

  test("starts the items in the order of the queue through the slots", async () => {
    const world = build({ parallelRuns: 2 });
    await world.fillSlots();
    world.finish("item-a");
    await world.fillSlots();
    world.finish("item-c");
    await world.fillSlots();

    expect(world.started).toEqual(["item-a", "item-c", "item-r", "item-b"]);
  });

  test("makes the review wait for the writer of its pull request", async () => {
    const world = build({ parallelRuns: 3 });

    await world.fillSlots();

    expect(world.blocks.reasonOf("item-r")).toBe("pull_request_busy");
  });

  test("makes the second implementation wait for the first in the same repository", async () => {
    const world = build({ parallelRuns: 3 });

    await world.fillSlots();

    expect(world.blocks.reasonOf("item-b")).toBe("repository_busy");
  });

  test("takes the waits off the items once they start", async () => {
    const world = build({ parallelRuns: 2 });
    await world.fillSlots();
    world.finish("item-a");
    await world.fillSlots();
    world.finish("item-c");
    await world.fillSlots();

    expect(world.blocks.list()).toEqual([]);
  });

  test("starts one item at a time with one slot", async () => {
    const world = build({ parallelRuns: 1 });

    expect(await world.fillSlots()).toEqual(["item-a"]);
  });
});

describe("two writers in one repository", () => {
  test("starts the second implementation of the repository beside the first", async () => {
    const world = build({ parallelRuns: 3, parallelWrites: 2 });

    expect(await world.fillSlots()).toEqual(["item-a", "item-b", "item-c"]);
  });

  test("still makes the review wait for the writer of its pull request", async () => {
    const world = build({ parallelRuns: 3, parallelWrites: 2 });
    await world.fillSlots();
    world.finish("item-c");

    expect(await world.fillSlots()).toEqual([]);
    expect(world.blocks.reasonOf("item-r")).toBe("pull_request_busy");
  });

  test("does not go over the number of runs at once", async () => {
    const world = build({ parallelRuns: 2, parallelWrites: 2 });

    expect(await world.fillSlots()).toEqual(["item-a", "item-b"]);
  });

  test("makes the third implementation of the repository wait", async () => {
    const world = build({ parallelRuns: 3, parallelWrites: 2 }, true);
    await world.fillSlots();
    world.finish("item-c");

    expect(await world.fillSlots()).toEqual([]);
    expect(world.blocks.reasonOf("item-d")).toBe("repository_busy");
  });

  test("starts the third implementation once one of the two ended", async () => {
    const world = build({ parallelRuns: 3, parallelWrites: 2 }, true);
    await world.fillSlots();
    world.finish("item-c");
    await world.fillSlots();
    world.finish("item-b");

    expect(await world.fillSlots()).toEqual(["item-d"]);
  });

  test("keeps both writers going after the number is lowered, and makes the third one wait", async () => {
    const world = build({ parallelRuns: 3, parallelWrites: 2 }, true);
    await world.fillSlots();
    world.finish("item-c");
    world.change({ parallelWrites: 1 });

    expect(await world.fillSlots()).toEqual([]);
    expect(world.blocks.reasonOf("item-d")).toBe("repository_busy");
    expect(world.running()).toEqual(["item-a", "item-b"]);
  });

  test("starts no writer there until the writers are fewer than the lowered number", async () => {
    const world = build({ parallelRuns: 3, parallelWrites: 2 }, true);
    await world.fillSlots();
    world.finish("item-c");
    world.change({ parallelWrites: 1 });
    await world.fillSlots();
    world.finish("item-b");

    expect(await world.fillSlots()).toEqual([]);
    expect(world.blocks.reasonOf("item-d")).toBe("repository_busy");
  });
});
