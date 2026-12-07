import { describe, expect, test } from "bun:test";

import { createCheckBeforePush } from "@/server/application/check-before-push";
import type { CiCheckOutcome } from "@/server/application/check-ci-exposure";
import type { CiRepositoryRecord } from "@/server/application/ports/ci-exposure-records";
import type {
  FoundRepository,
  GithubAnswer,
} from "@/server/application/ports/github-repositories";
import type { ProductListItem } from "@/server/application/ports/product-repository";
import { createStartBlocks } from "@/server/application/start-blocks";
import type {
  CiAcceptance,
  CiExposureCheck,
  CiFinding,
} from "@/server/domain/ci-exposure";
import type { WorkItem } from "@/server/domain/work-item";

const AT = new Date("2026-12-06T09:00:00.000Z");
const NPM_TOKEN: CiFinding = { kind: "repository_secret", name: "NPM_TOKEN" };
const EXPOSED: CiExposureCheck = {
  findings: [NPM_TOKEN],
  checkedAt: AT,
  actionsEnabled: true,
};
const RUN = { workItemId: "item-1", repository: "acme/web" };
const PRODUCT: ProductListItem = {
  id: "p1",
  name: "Web",
  repositories: ["acme/web"],
};

const ITEM: WorkItem = {
  id: "item-1",
  source: "ui",
  number: 1,
  title: "Add search",
  kind: "feature",
  description: "",
  productId: "p1",
  repository: null,
  status: "running",
  createdAt: AT,
  updatedAt: AT,
  position: 1,
  effectiveProductId: "p1",
};

function record(
  check: CiExposureCheck,
  acceptance: CiAcceptance | null,
  fullName = "acme/web",
): CiRepositoryRecord {
  return {
    repository: { id: "r1", productId: "p1", fullName, githubId: "R_1" },
    check,
    acceptance,
  };
}

const SAFE_CHECK: CiExposureCheck = { ...EXPOSED, findings: [] };
const SAFE = record(SAFE_CHECK, null);
const ACCEPTED = record(EXPOSED, {
  accepted: [NPM_TOKEN],
  decidedAt: AT,
  choice: "accept",
});

type Options = {
  /** CI の確かめの答え。省くと、push してよい。 */
  outcome?: CiCheckOutcome;
  /** 保存した記録。`productId fullName` を鍵にする。省くと、`acme/web` の安全な記録だけ。 */
  rows?: Readonly<Record<string, CiRepositoryRecord>>;
  /** CI の確かめが書き換えた後の記録。省くと、書き換えない。 */
  rowsAfterCheck?: Readonly<Record<string, CiRepositoryRecord>>;
  /** null なら、作業項目は消してある。 */
  item?: WorkItem | null;
  products?: readonly ProductListItem[];
  /** 実行の名前で GitHub を引いた答え。省くと、行と同じ ID のリポジトリ。 */
  runName?: GithubAnswer<FoundRepository>;
};

// 実行の名前で引いたときに見つかる、GitHub の ID のリポジトリ。
function foundWithId(githubId: string): GithubAnswer<FoundRepository> {
  return {
    ok: true,
    value: {
      viewerLogin: "kumo-labs",
      repository: {
        githubId,
        fullName: "acme/site",
        isPrivate: false,
        isArchived: false,
        permission: "ADMIN",
        owner: { kind: "organization", login: "acme", viewerIsMember: true },
      },
    },
  };
}

// 改名の後の世界。行は新しい名前 `acme/site` にあり、実行は古い名前 `acme/web` を持つ。
const RENAMED: Options = {
  rows: { "p1 acme/site": record(SAFE_CHECK, null, "acme/site") },
  products: [{ ...PRODUCT, repositories: ["acme/site"] }],
};

function setUp(options: Options = {}) {
  const blocks = createStartBlocks();
  const asked: unknown[] = [];
  const lookups: [string, string][] = [];
  const runNameLookups: string[] = [];
  let rows = options.rows ?? { "p1 acme/web": SAFE };
  const check = createCheckBeforePush({
    checkCiExposure: async (target) => {
      asked.push(target);
      rows = options.rowsAfterCheck ?? rows;
      return options.outcome ?? { kind: "clear" };
    },
    records: {
      findByName: (productId, fullName) => {
        lookups.push([productId, fullName]);
        return rows[`${productId} ${fullName}`];
      },
    },
    blocks,
    workItems: {
      findById: (id) => {
        const item = options.item === undefined ? ITEM : options.item;
        return item !== null && id === item.id ? item : undefined;
      },
    },
    products: { list: () => [...(options.products ?? [PRODUCT])] },
    github: {
      findByName: async (fullName) => {
        runNameLookups.push(fullName);
        return options.runName ?? foundWithId("R_1");
      },
    },
  });
  return { check, blocks, asked, lookups, runNameLookups };
}

describe("createCheckBeforePush", () => {
  test("asks the CI check with the product, the name and the GitHub ID of the row", async () => {
    const world = setUp();

    await world.check(RUN);

    expect(world.asked).toEqual([
      { productId: "p1", fullName: "acme/web", githubId: "R_1" },
    ]);
  });

  test("looks the record up with the name the work item uses now", async () => {
    const world = setUp(RENAMED);

    await world.check(RUN);

    expect(world.lookups).toEqual([
      ["p1", "acme/site"],
      ["p1", "acme/site"],
    ]);
  });

  test("lets the push go when the old name still points to the same repository", async () => {
    const world = setUp(RENAMED);

    expect(await world.check(RUN)).toEqual({
      kind: "clear",
      holdCiFiles: true,
    });
  });

  test("looks the name of the run up after a rename", async () => {
    const world = setUp(RENAMED);

    await world.check(RUN);

    expect(world.runNameLookups).toEqual(["acme/web"]);
  });

  test("does not look the name of the run up without a rename", async () => {
    const world = setUp();

    await world.check(RUN);

    expect(world.runNameLookups).toEqual([]);
  });

  test.each<[string, Options]>([
    [
      "a decision needed",
      { outcome: { kind: "needs_decision", repositoryId: "r1" } },
    ],
    ["gh failed", { outcome: { kind: "failed", failure: "gh_network" } }],
    ["no row", { rows: {} }],
    ["row removed during the check", { rowsAfterCheck: {} }],
    ["no product", { item: { ...ITEM, productId: null } }],
    ["no work item", { item: null }],
    [
      "old name now another repository",
      { ...RENAMED, runName: foundWithId("R_2") },
    ],
    [
      "old name now nothing",
      {
        ...RENAMED,
        runName: {
          ok: true,
          value: { viewerLogin: "kumo-labs", repository: null },
        },
      },
    ],
    [
      "old name unreadable",
      { ...RENAMED, runName: { ok: false, failure: "gh_network" } },
    ],
  ])("blocks the push (%s)", async (_case, options) => {
    const world = setUp(options);

    expect(await world.check(RUN)).toEqual({ kind: "blocked" });
  });

  test.each<[string, Options, string | null]>([
    [
      "a decision needed",
      { outcome: { kind: "needs_decision", repositoryId: "r1" } },
      "r1",
    ],
    ["gh failed", { outcome: { kind: "failed", failure: "gh_network" } }, null],
    ["no row", { rows: {} }, null],
    ["no product", { item: { ...ITEM, productId: null } }, null],
    [
      "old name now another repository",
      { ...RENAMED, runName: foundWithId("R_2") },
      null,
    ],
  ])(
    "marks the work item with the CI mark (%s)",
    async (_case, options, repositoryId) => {
      const world = setUp(options);

      await world.check(RUN);

      expect(world.blocks.get("item-1")).toEqual({
        reason: "ci_exposure",
        repositoryId,
      });
    },
  );

  test("asks GitHub nothing without a row", async () => {
    const world = setUp({ rows: {} });

    await world.check(RUN);

    expect(world.asked).toEqual([]);
  });

  test.each<[string, CiRepositoryRecord, boolean]>([
    [
      "held",
      record(EXPOSED, {
        accepted: [NPM_TOKEN],
        decidedAt: AT,
        choice: "hold_ci_files",
      }),
      true,
    ],
    ["accepted", ACCEPTED, false],
    [
      "Actions disabled",
      record({ ...SAFE_CHECK, actionsEnabled: false }, null),
      false,
    ],
    ["safe", SAFE, true],
  ])("tells whether to hold the CI files (%s)", async (_case, stored, hold) => {
    const world = setUp({ rows: { "p1 acme/web": stored } });

    expect(await world.check(RUN)).toEqual({
      kind: "clear",
      holdCiFiles: hold,
    });
  });

  test("decides the hold from the record read after the check", async () => {
    const world = setUp({ rowsAfterCheck: { "p1 acme/web": ACCEPTED } });

    expect(await world.check(RUN)).toEqual({
      kind: "clear",
      holdCiFiles: false,
    });
  });

  test("leaves the work item unmarked when the push may go", async () => {
    const world = setUp();

    await world.check(RUN);

    expect(world.blocks.get("item-1")).toBeUndefined();
  });
});
