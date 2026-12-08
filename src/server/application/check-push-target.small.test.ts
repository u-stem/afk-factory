import { describe, expect, test } from "bun:test";

import { createCheckPushTarget } from "@/server/application/check-push-target";
import type {
  FoundRepository,
  GithubAnswer,
} from "@/server/application/ports/github-repositories";
import type {
  ProductListItem,
  RepositoryRow,
} from "@/server/application/ports/product-repository";
import type { WorkItem } from "@/server/domain/work-item";

const AT = new Date("2026-12-06T09:00:00.000Z");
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

function row(fullName: string, githubId: string | null): RepositoryRow {
  return { id: "r1", productId: "p1", fullName, githubId, lastCheck: null };
}

type Options = {
  /** 保存した行。`productId fullName` を鍵にする。省くと、`acme/web` の行だけ。 */
  rows?: Readonly<Record<string, RepositoryRow>>;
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
  rows: { "p1 acme/site": row("acme/site", "R_1") },
  products: [{ ...PRODUCT, repositories: ["acme/site"] }],
};

function setUp(options: Options = {}) {
  const lookups: [string, string][] = [];
  const runNameLookups: string[] = [];
  const rows = options.rows ?? { "p1 acme/web": row("acme/web", "R_1") };
  const check = createCheckPushTarget({
    workItems: {
      findById: (id) => {
        const item = options.item === undefined ? ITEM : options.item;
        return item !== null && id === item.id ? item : undefined;
      },
    },
    products: {
      list: () => [...(options.products ?? [PRODUCT])],
      findRepository: (productId, fullName) => {
        lookups.push([productId, fullName]);
        return rows[`${productId} ${fullName}`];
      },
    },
    github: {
      findByName: async (fullName) => {
        runNameLookups.push(fullName);
        return options.runName ?? foundWithId("R_1");
      },
    },
  });
  return { check, lookups, runNameLookups };
}

describe("createCheckPushTarget", () => {
  test("lets the push go without a rename", async () => {
    const world = setUp();

    expect(await world.check(RUN)).toEqual({ kind: "clear" });
  });

  test("looks nothing up without a rename", async () => {
    const world = setUp();

    await world.check(RUN);

    expect([world.lookups, world.runNameLookups]).toEqual([[], []]);
  });

  test("lets the push go when the work item has no product", async () => {
    const world = setUp({ item: { ...ITEM, productId: null } });

    expect(await world.check(RUN)).toEqual({ kind: "clear" });
  });

  test("lets the push go when the work item is gone", async () => {
    const world = setUp({ item: null });

    expect(await world.check(RUN)).toEqual({ kind: "clear" });
  });

  test("looks the row up with the name the work item uses now", async () => {
    const world = setUp(RENAMED);

    await world.check(RUN);

    expect(world.lookups).toEqual([["p1", "acme/site"]]);
  });

  test("lets the push go when the old name still points to the same repository", async () => {
    const world = setUp(RENAMED);

    expect(await world.check(RUN)).toEqual({ kind: "clear" });
  });

  test("looks the name of the run up after a rename", async () => {
    const world = setUp(RENAMED);

    await world.check(RUN);

    expect(world.runNameLookups).toEqual(["acme/web"]);
  });

  test("blocks the push when the old name now points to another repository", async () => {
    const world = setUp({ ...RENAMED, runName: foundWithId("R_2") });

    expect(await world.check(RUN)).toEqual({
      kind: "blocked",
      detail: "the push target acme/web no longer points at acme/site",
    });
  });

  test("blocks the push when the old name now points to nothing", async () => {
    const world = setUp({
      ...RENAMED,
      runName: {
        ok: true,
        value: { viewerLogin: "kumo-labs", repository: null },
      },
    });

    expect(await world.check(RUN)).toEqual({
      kind: "blocked",
      detail: "the push target acme/web no longer points at acme/site",
    });
  });

  test("blocks the push when the row has no GitHub ID to compare", async () => {
    const world = setUp({
      ...RENAMED,
      rows: { "p1 acme/site": row("acme/site", null) },
    });

    expect(await world.check(RUN)).toEqual({
      kind: "blocked",
      detail: "the push target acme/web no longer points at acme/site",
    });
  });

  test("blocks the push when GitHub cannot be asked", async () => {
    const world = setUp({
      ...RENAMED,
      runName: { ok: false, failure: "gh_network" },
    });

    expect(await world.check(RUN)).toEqual({
      kind: "blocked",
      detail: "could not verify the push target acme/web on GitHub: gh_network",
    });
  });

  test("blocks the push when the renamed repository has no row", async () => {
    const world = setUp({ ...RENAMED, rows: {} });

    expect(await world.check(RUN)).toEqual({
      kind: "blocked",
      detail:
        "the repository acme/site that acme/web was renamed to is not registered, so the push target cannot be verified",
    });
  });

  test("asks GitHub nothing when the renamed repository has no row", async () => {
    const world = setUp({ ...RENAMED, rows: {} });

    await world.check(RUN);

    expect(world.runNameLookups).toEqual([]);
  });
});
