import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { ProductValues } from "@/server/domain/product";
import type { NewRepository } from "@/server/domain/repository";
import { isReadableSettingChange } from "@/server/domain/setting-change";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteSettingChangeRepository } from "@/server/infrastructure/db/sqlite-setting-change-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

// 設定の履歴への書き込みを確かめる。保存の振る舞いは、sqlite-product-repository.medium.test.ts が確かめる。

const CREATED_AT = new Date("2026-12-01T09:00:00.000Z");
const NOW = new Date("2026-12-10T01:00:00.000Z");
const CHECKED_AT = new Date("2026-12-05T09:00:00.000Z");
const OK = { result: "ok", checkedAt: CHECKED_AT } as const;

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

function setUp() {
  return createSqliteProductRepository(db, {
    clock: { now: () => NOW },
    entry: "api",
  });
}

function product(id: string, name = `Name of ${id}`): ProductValues {
  return { id, name, createdAt: CREATED_AT, updatedAt: CREATED_AT };
}

function repositoryOf(
  productId: string,
  fullName: string,
  id: string,
  githubId: string | null = null,
): NewRepository {
  return { id, productId, fullName, githubId, createdAt: CREATED_AT };
}

// 古い順に、履歴の主な列を返す。時刻は、1つのテストが確かめる。
function history() {
  return createSqliteSettingChangeRepository(db)
    .list({ since: null, until: null, limit: 100 })
    .filter(isReadableSettingChange)
    .toReversed()
    .map(
      ({ scope, targetId, targetLabel, key, before, after, actor, entry }) => ({
        scope,
        targetId,
        targetLabel,
        key,
        before,
        after,
        actor,
        entry,
      }),
    );
}

// 履歴のうち、設定した後の行だけを返す。準備で足した行を除く。
function historyAfter(setUpCount: number) {
  return history().slice(setUpCount);
}

const HUMAN = { actor: "human", entry: "api" } as const;
const FACTORY = { actor: "factory", entry: "factory" } as const;

describe("add", () => {
  test("records the new product with its name", () => {
    setUp().add(product("p", "Blog"));

    expect(history()).toEqual([
      {
        scope: "product",
        targetId: "p",
        targetLabel: "Blog",
        key: "added",
        before: null,
        after: "Blog",
        ...HUMAN,
      },
    ]);
  });

  test("records the time of the clock for a write that has no time of its own", () => {
    const repository = setUp();
    repository.add(product("p"));
    repository.setIssueLabelPrefix("p", "team");

    expect(
      createSqliteSettingChangeRepository(db)
        .list({ since: null, until: null, limit: 1 })
        .filter(isReadableSettingChange)[0]?.changedAt,
    ).toEqual(NOW);
  });

  test("records the entry that the repository was made for", () => {
    createSqliteProductRepository(db, {
      clock: { now: () => NOW },
      entry: "mcp",
    }).add(product("p"));

    expect(history()[0]).toMatchObject({ entry: "mcp", actor: "human" });
  });

  test("records the time of the product for an addition, not the time of the clock", () => {
    setUp().add(product("p"));

    expect(
      createSqliteSettingChangeRepository(db)
        .list({ since: null, until: null, limit: 1 })
        .filter(isReadableSettingChange)[0]?.changedAt,
    ).toEqual(CREATED_AT);
  });

  test("records nothing when the name is taken", () => {
    const repository = setUp();
    repository.add(product("p", "Blog"));

    repository.add(product("q", "Blog"));

    expect(history().length).toBe(1);
  });

  test("writes no product when the history cannot be written", () => {
    const repository = setUp();
    db.run(sql`DROP TABLE setting_changes`);

    try {
      repository.add(product("p"));
    } catch {
      // 履歴の表がないので、追加は失敗する。確かめるのは、その後のプロダクトである。
    }

    expect(repository.list()).toEqual([]);
  });
});

describe("rename", () => {
  test("records the old and the new name", () => {
    const repository = setUp();
    repository.add(product("p", "Blog"));

    repository.rename("p", "Diary", NOW);

    expect(historyAfter(1)).toEqual([
      {
        scope: "product",
        targetId: "p",
        targetLabel: "Diary",
        key: "name",
        before: "Blog",
        after: "Diary",
        ...HUMAN,
      },
    ]);
  });

  test("records the time that the caller gave, so that it matches the update time", () => {
    const repository = setUp();
    repository.add(product("p", "Blog"));
    const later = new Date("2026-12-03T00:00:00.000Z");

    repository.rename("p", "Diary", later);

    expect(
      createSqliteSettingChangeRepository(db)
        .list({ since: null, until: null, limit: 1 })
        .filter(isReadableSettingChange)[0]?.changedAt,
    ).toEqual(later);
  });

  test.each([
    ["the same name", "p", "Blog"],
    ["a product that does not exist", "x", "Diary"],
    ["a name that is taken", "p", "Taken"],
  ])("records nothing for %s", (_case, id, name) => {
    const repository = setUp();
    repository.add(product("p", "Blog"));
    repository.add(product("q", "Taken"));

    repository.rename(id, name, NOW);

    expect(historyAfter(2)).toEqual([]);
  });
});

describe("markDeleted and restore", () => {
  test("records the deletion of a product", () => {
    const repository = setUp();
    repository.add(product("p", "Blog"));

    repository.markDeleted("p", NOW);

    expect(historyAfter(1)).toEqual([
      {
        scope: "product",
        targetId: "p",
        targetLabel: "Blog",
        key: "deleted",
        before: null,
        after: null,
        ...HUMAN,
      },
    ]);
  });

  test("records nothing for a product that is already deleted", () => {
    const repository = setUp();
    repository.add(product("p"));
    repository.markDeleted("p", NOW);

    repository.markDeleted("p", NOW);

    expect(historyAfter(2)).toEqual([]);
  });

  test("records the restoration of a deleted product", () => {
    const repository = setUp();
    repository.add(product("p", "Blog"));
    repository.markDeleted("p", NOW);

    repository.restore("p");

    expect(historyAfter(2)).toEqual([
      {
        scope: "product",
        targetId: "p",
        targetLabel: "Blog",
        key: "restored",
        before: null,
        after: null,
        ...HUMAN,
      },
    ]);
  });

  test.each([
    ["a product that is alive", "p"],
    ["a product that does not exist", "x"],
  ])("records nothing when %s is restored", (_case, id) => {
    const repository = setUp();
    repository.add(product("p"));

    repository.restore(id);

    expect(historyAfter(1)).toEqual([]);
  });

  test("records nothing when the name was taken in the meantime", () => {
    const repository = setUp();
    repository.add(product("p", "Blog"));
    repository.markDeleted("p", NOW);
    repository.add(product("q", "Blog"));

    repository.restore("p");

    expect(historyAfter(4)).toEqual([]);
  });
});

describe("purgeDeletedBefore", () => {
  test("records the purge of each product as an act of the factory", () => {
    const repository = setUp();
    repository.add(product("p", "Blog"));
    repository.add(product("q", "Diary"));
    repository.markDeleted("p", CREATED_AT);

    repository.purgeDeletedBefore(NOW.getTime(), "factory");

    expect(historyAfter(3)).toEqual([
      {
        scope: "product",
        targetId: "p",
        targetLabel: "Blog",
        key: "purged",
        before: null,
        after: null,
        ...FACTORY,
      },
    ]);
  });

  test("keeps the history of a product that was purged", () => {
    const repository = setUp();
    repository.add(product("p"));
    repository.markDeleted("p", CREATED_AT);

    repository.purgeDeletedBefore(NOW.getTime(), "factory");

    expect(history().map((row) => row.key)).toEqual([
      "added",
      "deleted",
      "purged",
    ]);
  });

  test("records nothing when no product is old enough", () => {
    const repository = setUp();
    repository.add(product("p"));
    repository.markDeleted("p", NOW);

    repository.purgeDeletedBefore(CREATED_AT.getTime(), "factory");

    expect(historyAfter(2)).toEqual([]);
  });
});

describe("addRepository and removeRepository", () => {
  const MEMBER = { productId: "p", productName: "Blog" };

  test("records the registration with the product that it belongs to", () => {
    const repository = setUp();
    repository.add(product("p", "Blog"));

    repository.addRepository(repositoryOf("p", "acme/blog", "r1"));

    expect(historyAfter(1)).toEqual([
      {
        scope: "repository",
        targetId: "r1",
        targetLabel: "acme/blog",
        key: "registered",
        before: null,
        after: MEMBER,
        ...HUMAN,
      },
    ]);
  });

  test.each([
    ["a product that does not exist", repositoryOf("x", "acme/blog", "r2")],
    ["a repository that is registered", repositoryOf("p", "acme/blog", "r2")],
  ])("records nothing for %s", (_case, repositoryRow) => {
    const repository = setUp();
    repository.add(product("p", "Blog"));
    repository.addRepository(repositoryOf("p", "acme/blog", "r1"));

    repository.addRepository(repositoryRow);

    expect(historyAfter(2)).toEqual([]);
  });

  test("records nothing for the extension repository of a product", () => {
    const repository = setUp();
    repository.add(product("p", "Blog"));
    repository.setExtension("p", { fullName: "acme/ext", githubId: "R_9" });

    repository.addRepository(repositoryOf("p", "acme/ext", "r1", "R_9"));

    expect(historyAfter(2)).toEqual([]);
  });

  test("records the removal with the product that it belonged to", () => {
    const repository = setUp();
    repository.add(product("p", "Blog"));
    repository.addRepository(repositoryOf("p", "acme/blog", "r1"));

    repository.removeRepository("p", "r1", false);

    expect(historyAfter(2)).toEqual([
      {
        scope: "repository",
        targetId: "r1",
        targetLabel: "acme/blog",
        key: "removed",
        before: MEMBER,
        after: null,
        ...HUMAN,
      },
    ]);
  });

  test.each([
    ["a product that does not exist", "x", "r1"],
    ["a repository that does not exist", "p", "x"],
  ])("records nothing for the removal of %s", (_case, productId, id) => {
    const repository = setUp();
    repository.add(product("p", "Blog"));
    repository.addRepository(repositoryOf("p", "acme/blog", "r1"));

    repository.removeRepository(productId, id, false);

    expect(historyAfter(2)).toEqual([]);
  });
});

describe("setExtension and clearExtension", () => {
  const FIRST = { fullName: "acme/first", githubId: "R_1" };
  const SECOND = { fullName: "acme/second", githubId: "R_2" };

  function extensionChange(
    before: Record<string, string> | null,
    after: Record<string, string> | null,
    owner = "Blog",
  ) {
    return {
      scope: "product" as const,
      targetId: "p",
      targetLabel: owner,
      key: "extension",
      before,
      after,
      ...HUMAN,
    };
  }

  test("records the repository that was tied", () => {
    const repository = setUp();
    repository.add(product("p", "Blog"));

    repository.setExtension("p", FIRST);

    expect(historyAfter(1)).toEqual([extensionChange(null, FIRST)]);
  });

  test("records the repository that was replaced", () => {
    const repository = setUp();
    repository.add(product("p", "Blog"));
    repository.setExtension("p", FIRST);

    repository.setExtension("p", SECOND);

    expect(historyAfter(2)).toEqual([extensionChange(FIRST, SECOND)]);
  });

  test("records nothing for the same repository tied again", () => {
    const repository = setUp();
    repository.add(product("p", "Blog"));
    repository.setExtension("p", FIRST);

    repository.setExtension("p", FIRST);

    expect(historyAfter(2)).toEqual([]);
  });

  test("records the new name when the same repository is tied under a new name", () => {
    const repository = setUp();
    repository.add(product("p", "Blog"));
    repository.setExtension("p", FIRST);

    repository.setExtension("p", { fullName: "acme/renamed", githubId: "R_1" });

    expect(historyAfter(2)).toEqual([
      extensionChange(FIRST, { fullName: "acme/renamed", githubId: "R_1" }),
    ]);
  });

  test.each([
    ["a product that does not exist", "x", false],
    ["an occupied slot that must stay empty", "p", true],
  ])("records nothing for %s", (_case, id, ifEmpty) => {
    const repository = setUp();
    repository.add(product("p", "Blog"));
    repository.setExtension("p", FIRST);

    repository.setExtension(id, SECOND, { ifEmpty });

    expect(historyAfter(2)).toEqual([]);
  });

  test("records nothing for a repository that is a work repository", () => {
    const repository = setUp();
    repository.add(product("p", "Blog"));
    repository.addRepository(repositoryOf("p", "acme/blog", "r1", "R_3"));

    repository.setExtension("p", { fullName: "acme/blog", githubId: "R_3" });

    expect(historyAfter(2)).toEqual([]);
  });

  test("records the repository that was cleared", () => {
    const repository = setUp();
    repository.add(product("p", "Blog"));
    repository.setExtension("p", FIRST);

    repository.clearExtension("p", "R_1");

    expect(historyAfter(2)).toEqual([extensionChange(FIRST, null)]);
  });

  test.each([
    ["a product that does not exist", "x", "R_1"],
    ["a repository that is not the one tied", "p", "R_2"],
  ])("records nothing for the clearing of %s", (_case, id, githubId) => {
    const repository = setUp();
    repository.add(product("p", "Blog"));
    repository.setExtension("p", FIRST);

    repository.clearExtension(id, githubId);

    expect(historyAfter(2)).toEqual([]);
  });

  test("records nothing when no repository is tied", () => {
    const repository = setUp();
    repository.add(product("p", "Blog"));

    repository.clearExtension("p", "R_1");

    expect(historyAfter(1)).toEqual([]);
  });
});

describe("renameExtension", () => {
  test("records the new name for every product that tied the repository, as an act of the factory", () => {
    const repository = setUp();
    repository.add(product("p", "Blog"));
    repository.add(product("q", "Diary"));
    repository.setExtension("p", { fullName: "acme/old", githubId: "R_1" });
    repository.setExtension("q", { fullName: "acme/old", githubId: "R_1" });
    repository.markDeleted("q", NOW);

    repository.renameExtension("R_1", "acme/new", "factory");

    expect(
      historyAfter(5).map(({ targetLabel, before, after, actor, entry }) => ({
        targetLabel,
        before,
        after,
        actor,
        entry,
      })),
    ).toEqual(
      ["Blog", "Diary"].map((targetLabel) => ({
        targetLabel,
        before: { fullName: "acme/old", githubId: "R_1" },
        after: { fullName: "acme/new", githubId: "R_1" },
        ...FACTORY,
      })),
    );
  });

  test("records nothing for a product that already has the name", () => {
    const repository = setUp();
    repository.add(product("p"));
    repository.setExtension("p", { fullName: "acme/new", githubId: "R_1" });

    repository.renameExtension("R_1", "acme/new", "factory");

    expect(historyAfter(2)).toEqual([]);
  });

  test("records nothing for a product that tied another repository", () => {
    const repository = setUp();
    repository.add(product("p"));
    repository.setExtension("p", { fullName: "acme/old", githubId: "R_2" });

    repository.renameExtension("R_1", "acme/new", "factory");

    expect(historyAfter(2)).toEqual([]);
  });
});

describe("recordRepositoryCheck", () => {
  const RENAMED = { githubId: "R_1", fullName: "acme/new" };

  test("records nothing when it merges a row into another row of the same repository", () => {
    const repository = setUp();
    repository.add(product("p", "Blog"));
    repository.addRepository(repositoryOf("p", "acme/old", "legacy"));
    repository.addRepository(repositoryOf("p", "acme/new", "current", "R_1"));

    repository.recordRepositoryCheck("legacy", {
      check: OK,
      identity: RENAMED,
    });

    expect(historyAfter(3)).toEqual([]);
  });

  test("records nothing when it only writes back the id and the name", () => {
    const repository = setUp();
    repository.add(product("p", "Blog"));
    repository.addRepository(repositoryOf("p", "acme/old", "r1"));

    repository.recordRepositoryCheck("r1", { check: OK, identity: RENAMED });

    expect(historyAfter(2)).toEqual([]);
  });

  test("records nothing for a result that only denies the repository", () => {
    const repository = setUp();
    repository.add(product("p", "Blog"));
    repository.addRepository(repositoryOf("p", "acme/old", "r1"));

    repository.recordRepositoryCheck("r1", {
      check: { result: "archived", checkedAt: CHECKED_AT },
      identity: null,
    });

    expect(historyAfter(2)).toEqual([]);
  });
});

describe("setIssueLabelPrefix", () => {
  function prefixChange(before: string | null, after: string | null) {
    return {
      scope: "product" as const,
      targetId: "p",
      targetLabel: "Blog",
      key: "issueLabelPrefix",
      before,
      after,
      ...HUMAN,
    };
  }

  test("records the prefix that was set", () => {
    const repository = setUp();
    repository.add(product("p", "Blog"));

    repository.setIssueLabelPrefix("p", "team");

    expect(historyAfter(1)).toEqual([prefixChange(null, "team")]);
  });

  test("records that the prefix was cleared to follow the factory", () => {
    const repository = setUp();
    repository.add(product("p", "Blog"));
    repository.setIssueLabelPrefix("p", "team");

    repository.setIssueLabelPrefix("p", null);

    expect(historyAfter(2)).toEqual([prefixChange("team", null)]);
  });

  test("records nothing for the same prefix", () => {
    const repository = setUp();
    repository.add(product("p", "Blog"));
    repository.setIssueLabelPrefix("p", "team");

    repository.setIssueLabelPrefix("p", "team");

    expect(historyAfter(2)).toEqual([]);
  });

  test("records nothing for a product that does not exist", () => {
    const repository = setUp();

    repository.setIssueLabelPrefix("x", "team");

    expect(history()).toEqual([]);
  });
});

describe("setRunLimits", () => {
  function limitChange(
    key: "timeLimitMinutes" | "budgetUsd",
    before: number | null,
    after: number | null,
  ) {
    return {
      scope: "product" as const,
      targetId: "p",
      targetLabel: "Blog",
      key,
      before,
      after,
      ...HUMAN,
    };
  }

  test("records each limit that changed, with null for following the factory", () => {
    const repository = setUp();
    repository.add(product("p", "Blog"));

    repository.setRunLimits("p", { timeLimitMinutes: 30, budgetUsd: 4.5 });
    repository.setRunLimits("p", { timeLimitMinutes: null });

    expect(historyAfter(1)).toEqual([
      limitChange("timeLimitMinutes", null, 30),
      limitChange("budgetUsd", null, 4.5),
      limitChange("timeLimitMinutes", 30, null),
    ]);
  });

  test("records nothing when the values do not change", () => {
    const repository = setUp();
    repository.add(product("p", "Blog"));
    repository.setRunLimits("p", { budgetUsd: 4.5 });

    repository.setRunLimits("p", { timeLimitMinutes: null, budgetUsd: 4.5 });

    expect(historyAfter(2)).toEqual([]);
  });
});
