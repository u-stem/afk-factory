import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq, sql } from "drizzle-orm";

import type { ProductValues } from "@/server/domain/product";
import type { NewRepository } from "@/server/domain/repository";
import type { NewWorkItem } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  inputRequests,
  products,
  repositories,
  runs,
  workItems,
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { systemClock } from "@/server/infrastructure/system-clock";

const CREATED_AT = new Date("2026-12-01T09:00:00.123Z");
const LATER = new Date("2026-12-01T10:00:00.456Z");
const DELETED_AT = new Date("2026-12-02T09:00:00.000Z");
const THRESHOLD = new Date("2026-11-02T09:00:00.000Z");
const CHECKED_AT = new Date("2026-12-05T09:00:00.000Z");

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

function product(
  id: string,
  name = `Name of ${id}`,
  createdAt = CREATED_AT,
): ProductValues {
  return { id, name, createdAt, updatedAt: createdAt };
}

function repositoryOf(
  productId: string,
  fullName: string,
  id = `${productId}-${fullName}`,
  githubId: string | null = null,
): NewRepository {
  return { id, productId, fullName, githubId, createdAt: CREATED_AT };
}

function listIds(): string[] {
  return createSqliteProductRepository(db, { clock: systemClock, entry: "api" })
    .list()
    .map((summary) => summary.id);
}

function fullNamesOf(id: string): string[] | undefined {
  return createSqliteProductRepository(db, { clock: systemClock, entry: "api" })
    .findById(id)
    ?.repositories.map((repository) => repository.fullName);
}

// 作業項目の repository と updated_at の生の値を読む。消した作業項目も読む。
function rawItemOf(id: string) {
  return db
    .select({
      repository: workItems.repository,
      updatedAt: workItems.updatedAt,
    })
    .from(workItems)
    .where(eq(workItems.id, id))
    .get();
}

function countRows(table: typeof products | typeof repositories): number {
  // `db.get` は行を配列で返すので、オブジェクトで読める `db.all` を使う。
  // 表を埋め込むと、drizzle は値ではなく表の名前として書く。
  const [row] = db.all<{ n: number }>(sql`SELECT count(*) AS n FROM ${table}`);
  if (row === undefined) throw new Error("count(*) returned no row");
  return row.n;
}

// 境目の1ミリ秒前、ちょうど、1ミリ秒後に消したプロダクトと、消していないプロダクトを作る。
// どのプロダクトにも、リポジトリを1つずつ付ける。
function deletedAroundThreshold() {
  const repository = createSqliteProductRepository(db, {
    clock: systemClock,
    entry: "api",
  });
  for (const id of ["before", "at", "after", "alive"]) {
    repository.add(product(id));
    repository.addRepository(repositoryOf(id, "acme/app"));
  }
  repository.markDeleted("before", new Date(THRESHOLD.getTime() - 1));
  repository.markDeleted("at", THRESHOLD);
  repository.markDeleted("after", new Date(THRESHOLD.getTime() + 1));
  return repository;
}

function workItemOf(
  id: string,
  productId: string | null,
  repository: string | null = null,
): NewWorkItem {
  return {
    id,
    source: "ui",
    title: `Title of ${id}`,
    kind: "feature",
    description: "",
    status: "todo",
    productId,
    repository,
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
  };
}

// 作業項目の product_id の生の値を読む。消した作業項目も読む。
function rawProductIdOf(id: string): string | null | undefined {
  return db
    .select({ productId: workItems.productId })
    .from(workItems)
    .where(eq(workItems.id, id))
    .get()?.productId;
}

describe("createSqliteProductRepository", () => {
  test("finds an added product without repositories", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });

    repository.add(product("p"));

    expect(repository.findById("p")).toEqual({
      ...product("p"),
      repositories: [],
      extension: null,
      workItemCount: 0,
    });
  });

  test("returns added for a new product", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });

    expect(repository.add(product("p"))).toBe("added");
  });

  test("rejects a second alive product with the same name", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p", "ブログ"));

    expect(repository.add(product("q", "ブログ"))).toBe("name_taken");
  });

  test("tells names apart by case", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p", "blog"));

    expect(repository.add(product("q", "Blog"))).toBe("added");
  });

  test("allows the name of a deleted product", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p", "ブログ"));
    repository.markDeleted("p", DELETED_AT);

    expect(repository.add(product("q", "ブログ"))).toBe("added");
  });

  test("rethrows a write error other than a name conflict", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p", "ブログ"));

    expect(() => repository.add(product("p", "日記"))).toThrow(
      "UNIQUE constraint failed: products.id",
    );
  });

  test("lists the alive products in the order they were created", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("b", "B", CREATED_AT));
    repository.add(product("a", "A", LATER));

    expect(listIds()).toEqual(["b", "a"]);
  });

  test("lists products created at the same time in id order", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("b", "B"));
    repository.add(product("a", "A"));

    expect(listIds()).toEqual(["a", "b"]);
  });

  test("lists each product by its id, name, and repositories", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p", "ブログ"));

    expect(repository.list()).toEqual([
      { id: "p", name: "ブログ", repositories: [] },
    ]);
  });

  test("lists the repositories of each product in the order of findById", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.add(product("q"));
    repository.addRepository(repositoryOf("p", "acme/web"));
    repository.addRepository(repositoryOf("p", "Zeta/app"));
    repository.addRepository(repositoryOf("p", "acme/App"));
    repository.addRepository(repositoryOf("p", "acme/app"));
    repository.addRepository(repositoryOf("q", "acme/notes"));

    expect(repository.list().map((summary) => summary.repositories)).toEqual([
      ["acme/App", "acme/app", "acme/web", "Zeta/app"],
      ["acme/notes"],
    ]);
  });

  test("leaves a deleted product out of the list", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.markDeleted("p", DELETED_AT);

    expect(listIds()).toEqual([]);
  });

  test("finds nothing for a deleted product", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.markDeleted("p", DELETED_AT);

    expect(repository.findById("p")).toBeUndefined();
  });

  test("stops at a row with a broken time", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    db.run(sql`UPDATE products SET created_at = 'not a time'`);

    expect(() => repository.findById("p")).toThrow(
      "Invalid product row p: createdAt invalid_value",
    );
  });

  test("renames a product with the update time", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p", "ブログ"));

    repository.rename("p", "日記", LATER);

    expect(repository.findById("p")).toEqual(
      expect.objectContaining({
        name: "日記",
        createdAt: CREATED_AT,
        updatedAt: LATER,
      }),
    );
  });

  test("returns renamed after renaming", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p", "ブログ"));

    expect(repository.rename("p", "日記", LATER)).toBe("renamed");
  });

  test("does not rename a deleted product", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p", "ブログ"));
    repository.markDeleted("p", DELETED_AT);

    expect(repository.rename("p", "日記", LATER)).toBe("not_found");
  });

  test("rejects a rename to the name of another alive product", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p", "ブログ"));
    repository.add(product("q", "日記"));

    expect(repository.rename("q", "ブログ", LATER)).toBe("name_taken");
  });

  test("marks an alive product as deleted", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));

    expect(repository.markDeleted("p", DELETED_AT)).toBe(true);
  });

  test("does not mark a product twice", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.markDeleted("p", DELETED_AT);

    expect(repository.markDeleted("p", DELETED_AT)).toBe(false);
  });

  test("restores a deleted product", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.markDeleted("p", DELETED_AT);

    repository.restore("p");

    expect(listIds()).toEqual(["p"]);
  });

  test("returns restored for an alive product", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));

    expect(repository.restore("p")).toBe("restored");
  });

  test("returns not_found when restoring an unknown product", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });

    expect(repository.restore("x")).toBe("not_found");
  });

  test("does not restore a product whose name is taken", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p", "ブログ"));
    repository.markDeleted("p", DELETED_AT);
    repository.add(product("q", "ブログ"));

    expect(repository.restore("p")).toBe("name_taken");
  });

  test("registers a repository to an alive product", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));

    expect(repository.addRepository(repositoryOf("p", "acme/blog"))).toBe(
      "added",
    );
  });

  test("shows the registered repository on the product", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.addRepository(repositoryOf("p", "acme/blog", "r"));

    expect(repository.findById("p")?.repositories).toEqual([
      { id: "r", fullName: "acme/blog", githubId: null },
    ]);
  });

  test("does not register a repository to a deleted product", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.markDeleted("p", DELETED_AT);

    expect(repository.addRepository(repositoryOf("p", "acme/blog"))).toBe(
      "product_not_found",
    );
  });

  test("rejects the same repository twice on one product", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.addRepository(repositoryOf("p", "acme/blog", "r1"));

    expect(repository.addRepository(repositoryOf("p", "acme/blog", "r2"))).toBe(
      "already_registered",
    );
  });

  test("registers one repository to two products", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.add(product("q"));
    repository.addRepository(repositoryOf("p", "acme/blog"));

    expect(repository.addRepository(repositoryOf("q", "acme/blog"))).toBe(
      "added",
    );
  });

  test("orders the repositories by name without regard to case", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.addRepository(repositoryOf("p", "Zeta/app"));
    repository.addRepository(repositoryOf("p", "acme/web"));
    repository.addRepository(repositoryOf("p", "acme/api"));

    expect(fullNamesOf("p")).toEqual(["acme/api", "acme/web", "Zeta/app"]);
  });

  test("orders repositories that differ only in case by case", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.addRepository(repositoryOf("p", "acme/app"));
    repository.addRepository(repositoryOf("p", "acme/App"));

    expect(fullNamesOf("p")).toEqual(["acme/App", "acme/app"]);
  });

  test("removes a repository of the product", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.addRepository(repositoryOf("p", "acme/blog", "r"));

    repository.removeRepository("p", "r", false);

    expect(fullNamesOf("p")).toEqual([]);
  });

  test("returns removed after removing a repository", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.addRepository(repositoryOf("p", "acme/blog", "r"));

    expect(repository.removeRepository("p", "r", false)).toEqual({
      kind: "removed",
    });
  });

  test("does not remove a repository of another product", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.add(product("q"));
    repository.addRepository(repositoryOf("p", "acme/blog", "r"));

    expect(repository.removeRepository("q", "r", false)).toEqual({
      kind: "not_found",
    });
  });

  test("does not remove a repository of a deleted product", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.addRepository(repositoryOf("p", "acme/blog", "r"));
    repository.markDeleted("p", DELETED_AT);

    expect(repository.removeRepository("p", "r", false)).toEqual({
      kind: "not_found",
    });
  });

  test("refuses to delete a product row that still has repositories", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.addRepository(repositoryOf("p", "acme/blog"));

    // `db.run` は SQLite のエラーを包んで文を変えるので、包まないクエリビルダーで消す。
    expect(() => db.delete(products).where(eq(products.id, "p")).run()).toThrow(
      "FOREIGN KEY constraint failed",
    );
  });

  test("refuses to delete a product row that still has work items", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    db.insert(workItems)
      .values({
        id: "w",
        number: 1,
        title: "Title",
        kind: "feature",
        description: "",
        position: 0,
        status: "todo",
        createdAt: CREATED_AT,
        updatedAt: CREATED_AT,
        productId: "p",
      })
      .run();

    // `db.run` は SQLite のエラーを包んで文を変えるので、包まないクエリビルダーで消す。
    expect(() => db.delete(products).where(eq(products.id, "p")).run()).toThrow(
      "FOREIGN KEY constraint failed",
    );
  });

  test("purges the products deleted at or before the threshold", () => {
    const repository = deletedAroundThreshold();

    repository.purgeDeletedBefore(THRESHOLD.getTime(), "factory");

    expect(countRows(products)).toBe(2);
  });

  test("counts the alive work items of the product", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.add(product("q"));
    const items = createSqliteWorkItemRepository(db);
    items.add(workItemOf("a", "p"));
    items.add(workItemOf("b", "p"));
    items.add(workItemOf("deleted", "p"));
    items.add(workItemOf("other", "q"));
    items.add(workItemOf("undecided", null));
    items.markDeleted("deleted", DELETED_AT);

    expect(repository.findById("p")?.workItemCount).toBe(2);
  });

  test.each([
    ["alive item", false],
    ["deleted item", true],
  ])(
    "makes the work items of a purged product undecided (%s)",
    (_case, deleted) => {
      const repository = deletedAroundThreshold();
      const items = createSqliteWorkItemRepository(db);
      items.add(workItemOf("w", "before"));
      if (deleted) items.markDeleted("w", DELETED_AT);

      repository.purgeDeletedBefore(THRESHOLD.getTime(), "factory");

      expect(rawProductIdOf("w")).toBeNull();
    },
  );

  test("keeps the update time of the work items it makes undecided", () => {
    const repository = deletedAroundThreshold();
    const items = createSqliteWorkItemRepository(db);
    items.add(workItemOf("w", "before"));

    repository.purgeDeletedBefore(THRESHOLD.getTime(), "factory");

    expect(items.findById("w")?.updatedAt).toEqual(CREATED_AT);
  });

  test("keeps the product of the work items of a product it does not purge", () => {
    const repository = deletedAroundThreshold();
    createSqliteWorkItemRepository(db).add(workItemOf("w", "after"));

    repository.purgeDeletedBefore(THRESHOLD.getTime(), "factory");

    expect(rawProductIdOf("w")).toBe("after");
  });

  test("purges the repositories of the purged products", () => {
    const repository = deletedAroundThreshold();

    repository.purgeDeletedBefore(THRESHOLD.getTime(), "factory");

    expect(countRows(repositories)).toBe(2);
  });

  test("returns the number of purged products", () => {
    const repository = deletedAroundThreshold();

    expect(repository.purgeDeletedBefore(THRESHOLD.getTime(), "factory")).toBe(
      2,
    );
  });
});

describe("findRepository", () => {
  test("finds the repository of the product by its name", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.addRepository(repositoryOf("p", "acme/blog", "r", "R_1"));

    expect(repository.findRepository("p", "acme/blog")).toEqual({
      id: "r",
      productId: "p",
      fullName: "acme/blog",
      githubId: "R_1",
      lastCheck: null,
    });
  });

  test("reads back the stored check", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.addRepository(repositoryOf("p", "acme/blog", "r", "R_1"));
    const check = { result: "archived", checkedAt: CHECKED_AT } as const;
    repository.recordRepositoryCheck("r", { check, identity: null });

    expect(repository.findRepository("p", "acme/blog")?.lastCheck).toEqual(
      check,
    );
  });

  test.each([
    ["another product", "q", "acme/blog"],
    ["another case", "p", "Acme/Blog"],
  ])("finds nothing (%s)", (_case, productId, fullName) => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.add(product("q"));
    repository.addRepository(repositoryOf("p", "acme/blog"));

    expect(repository.findRepository(productId, fullName)).toBeUndefined();
  });

  test("finds nothing in a deleted product", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.addRepository(repositoryOf("p", "acme/blog"));
    repository.markDeleted("p", DELETED_AT);

    expect(repository.findRepository("p", "acme/blog")).toBeUndefined();
  });

  test("stops at a row with an unknown check result", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.addRepository(repositoryOf("p", "acme/blog", "r", "R_1"));
    db.update(repositories)
      .set({ checkResult: "maybe", checkedAt: CHECKED_AT })
      .run();

    expect(() => repository.findRepository("p", "acme/blog")).toThrow(
      "Invalid repository row r: check_result invalid_value",
    );
  });
});

describe("addRepository with a GitHub id", () => {
  test("rejects the same GitHub id under another name in one product", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.addRepository(repositoryOf("p", "acme/old", "r1", "R_1"));

    expect(
      repository.addRepository(repositoryOf("p", "acme/new", "r2", "R_1")),
    ).toBe("already_registered");
  });
});

describe("addRepository with work items", () => {
  // p に acme/blog だけを登録し、選ばずに使う作業項目 w を、指定の状態で足した保存先を返す。
  function holding(status: string, deleted = false) {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.addRepository(repositoryOf("p", "acme/blog", "r"));
    const items = createSqliteWorkItemRepository(db);
    items.add(workItemOf("w", "p"));
    db.update(workItems).set({ status }).run();
    if (deleted) items.markDeleted("w", DELETED_AT);
    return repository;
  }

  test.each(["todo", "running", "paused", "in_review", "canceled"])(
    "pins an item to the only repository when a second one is added (%s)",
    (status) => {
      holding(status).addRepository(repositoryOf("p", "acme/api", "a"));

      expect(rawItemOf("w")?.repository).toBe("acme/blog");
    },
  );

  test("keeps the update time of a pinned item", () => {
    holding("running").addRepository(repositoryOf("p", "acme/api", "a"));

    expect(rawItemOf("w")?.updatedAt).toEqual(CREATED_AT);
  });

  test("leaves the choice of a deleted item empty", () => {
    holding("running", true).addRepository(repositoryOf("p", "acme/api", "a"));

    expect(rawItemOf("w")?.repository).toBeNull();
  });

  test("leaves the items alone when the repository is already registered", () => {
    const repository = holding("running");

    repository.addRepository(repositoryOf("p", "acme/blog", "again"));

    expect(rawItemOf("w")?.repository).toBeNull();
  });

  test("refuses to remove the first repository after a second one was added under a held item", () => {
    const repository = holding("paused");
    repository.addRepository(repositoryOf("p", "acme/api", "a"));

    expect(repository.removeRepository("p", "r", true)).toEqual({
      kind: "in_use",
    });
  });

  test("stops at a work item row with an unknown status", () => {
    const repository = holding("lost");

    expect(() =>
      repository.addRepository(repositoryOf("p", "acme/api", "a")),
    ).toThrow("Invalid work item row w: status invalid_value");
  });
});

describe("listRepositoryRegistrations", () => {
  test("returns when each row of a live product was registered", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.add(product("q"));
    repository.addRepository(repositoryOf("p", "acme/blog", "r1", "R_1"));
    repository.addRepository(repositoryOf("q", "acme/api", "r2", "R_2"));
    repository.markDeleted("q", CHECKED_AT);

    expect([...repository.listRepositoryRegistrations().keys()]).toEqual([
      "r1",
    ]);
  });
});

describe("listRepositoryChecks", () => {
  test("returns the last check of each row that has one, by row id", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.addRepository(repositoryOf("p", "acme/blog", "r1", "R_1"));
    repository.addRepository(repositoryOf("p", "acme/api", "r2", "R_2"));
    const denied = { result: "archived", checkedAt: CHECKED_AT } as const;
    repository.recordRepositoryCheck("r1", { check: denied, identity: null });

    expect([...repository.listRepositoryChecks("p")]).toEqual([["r1", denied]]);
  });

  test("returns nothing for a deleted product", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.addRepository(repositoryOf("p", "acme/blog", "r1", "R_1"));
    repository.recordRepositoryCheck("r1", {
      check: { result: "ok", checkedAt: CHECKED_AT },
      identity: { githubId: "R_1", fullName: "acme/blog" },
    });
    repository.markDeleted("p", CHECKED_AT);

    expect(repository.listRepositoryChecks("p").size).toBe(0);
  });
});

describe("recordRepositoryCheck", () => {
  // p と q に同じリポジトリ(R_1、古い名前 acme/old)を登録した保存先を返す。z にはリポジトリがない。
  function registeredTwice() {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.add(product("q"));
    repository.add(product("z"));
    repository.addRepository(repositoryOf("p", "acme/old", "rp", "R_1"));
    repository.addRepository(repositoryOf("q", "acme/old", "rq", "R_1"));
    return repository;
  }

  const RENAMED = { githubId: "R_1", fullName: "acme/new" };
  const OK = { result: "ok", checkedAt: CHECKED_AT } as const;

  test("renames the repository in every product that has its id", () => {
    registeredTwice().recordRepositoryCheck("rp", {
      check: OK,
      identity: RENAMED,
    });

    expect([fullNamesOf("p"), fullNamesOf("q")]).toEqual([
      ["acme/new"],
      ["acme/new"],
    ]);
  });

  test.each([
    ["alive item", false],
    ["deleted item", true],
  ])(
    "rewrites the work items that chose the old name (%s)",
    (_case, deleted) => {
      const repository = registeredTwice();
      const items = createSqliteWorkItemRepository(db);
      items.add(workItemOf("w", "q", "acme/old"));
      if (deleted) items.markDeleted("w", DELETED_AT);

      repository.recordRepositoryCheck("rp", { check: OK, identity: RENAMED });

      expect(rawItemOf("w")?.repository).toBe("acme/new");
    },
  );

  test("keeps the update time of the rewritten work items", () => {
    const repository = registeredTwice();
    createSqliteWorkItemRepository(db).add(workItemOf("w", "p", "acme/old"));

    repository.recordRepositoryCheck("rp", { check: OK, identity: RENAMED });

    expect(rawItemOf("w")?.updatedAt).toEqual(CREATED_AT);
  });

  test("leaves a work item of a product without the repository", () => {
    const repository = registeredTwice();
    createSqliteWorkItemRepository(db).add(workItemOf("w", "z", "acme/old"));

    repository.recordRepositoryCheck("rp", { check: OK, identity: RENAMED });

    expect(rawItemOf("w")?.repository).toBe("acme/old");
  });

  test("stores the result on every row of the same repository in the rename", () => {
    const repository = registeredTwice();

    repository.recordRepositoryCheck("rp", { check: OK, identity: RENAMED });

    expect(repository.findRepository("q", "acme/new")?.lastCheck).toEqual(OK);
  });

  test("stores a denial without renaming", () => {
    const repository = registeredTwice();
    const denied = { result: "no_push", checkedAt: CHECKED_AT } as const;

    repository.recordRepositoryCheck("rp", { check: denied, identity: null });

    expect(repository.findRepository("q", "acme/old")?.lastCheck).toEqual(
      denied,
    );
  });

  test("stores a denial on a row without an id in another product when the name is the same", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.add(product("q"));
    repository.addRepository(repositoryOf("p", "acme/blog", "rp", "R_1"));
    repository.addRepository(repositoryOf("q", "Acme/Blog", "rq"));
    const denied = { result: "no_push", checkedAt: CHECKED_AT } as const;

    repository.recordRepositoryCheck("rp", { check: denied, identity: null });

    expect(repository.findRepository("q", "Acme/Blog")?.lastCheck).toEqual(
      denied,
    );
  });

  test("does not store a denial on a row of another repository without an id", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.add(product("q"));
    repository.addRepository(repositoryOf("p", "acme/blog", "rp", "R_1"));
    repository.addRepository(repositoryOf("q", "acme/other", "rq"));
    const denied = { result: "no_push", checkedAt: CHECKED_AT } as const;

    repository.recordRepositoryCheck("rp", { check: denied, identity: null });

    expect(repository.findRepository("q", "acme/other")?.lastCheck).toBeNull();
  });

  test("stores a denial on a row without an id", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.addRepository(repositoryOf("p", "acme/blog", "r"));
    const denied = { result: "not_found", checkedAt: CHECKED_AT } as const;

    repository.recordRepositoryCheck("r", { check: denied, identity: null });

    expect(repository.findRepository("p", "acme/blog")?.lastCheck).toEqual(
      denied,
    );
  });

  test("fills the id of a repository registered without one", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.addRepository(repositoryOf("p", "acme/blog", "r"));

    repository.recordRepositoryCheck("r", {
      check: OK,
      identity: { githubId: "R_7", fullName: "acme/blog" },
    });

    expect(repository.findRepository("p", "acme/blog")?.githubId).toBe("R_7");
  });

  describe("when the repository is the extension repository of a product", () => {
    // 改名の前に登録した、ID のない行 acme/old と、同じリポジトリ(R_1)を結んだ拡張リポジトリ。
    function legacyAndExtension() {
      const repository = createSqliteProductRepository(db, {
        clock: systemClock,
        entry: "api",
      });
      repository.add(product("p"));
      repository.add(product("q"));
      repository.addRepository(repositoryOf("p", "acme/old", "r"));
      repository.setExtension("q", RENAMED);
      return repository;
    }

    test("does not write the id onto a row without one", () => {
      const repository = legacyAndExtension();

      repository.recordRepositoryCheck("r", { check: OK, identity: RENAMED });

      expect(repository.findRepository("p", "acme/old")?.githubId).toBeNull();
    });

    test("does not rename the row", () => {
      const repository = legacyAndExtension();

      repository.recordRepositoryCheck("r", { check: OK, identity: RENAMED });

      expect(fullNamesOf("p")).toEqual(["acme/old"]);
    });

    test("does not rename the work items that chose the old name", () => {
      const repository = legacyAndExtension();
      createSqliteWorkItemRepository(db).add(workItemOf("w", "p", "acme/old"));

      repository.recordRepositoryCheck("r", { check: OK, identity: RENAMED });

      expect(rawItemOf("w")?.repository).toBe("acme/old");
    });

    test("clears the earlier result of the row that kept the old name", () => {
      const repository = legacyAndExtension();

      repository.recordRepositoryCheck("r", { check: OK, identity: RENAMED });

      expect(repository.findRepository("p", "acme/old")?.lastCheck).toBeNull();
    });
  });

  test("merges an old row without an id into the row that has the id", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.addRepository(repositoryOf("p", "acme/old", "legacy"));
    repository.addRepository(repositoryOf("p", "acme/new", "current", "R_1"));

    repository.recordRepositoryCheck("legacy", {
      check: OK,
      identity: RENAMED,
    });

    expect(fullNamesOf("p")).toEqual(["acme/new"]);
  });

  test("removes the row without an id before renaming the row with the id", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.addRepository(repositoryOf("p", "acme/old", "rp", "R_1"));
    repository.addRepository(repositoryOf("p", "acme/new", "x"));

    repository.recordRepositoryCheck("rp", {
      check: OK,
      identity: RENAMED,
    });

    expect(fullNamesOf("p")).toEqual(["acme/new"]);
  });

  describe("when another repository holds the new name in a product", () => {
    // p に、確かめた行(acme/old、R_1)と、新しい名前を古いまま持つ別のリポジトリの行(acme/new、R_2)を登録する。
    // q には、確かめた行と同じリポジトリだけを登録する。
    function taken() {
      const repository = registeredTwice();
      repository.addRepository(repositoryOf("p", "acme/new", "other", "R_2"));
      repository.recordRepositoryCheck("rp", { check: OK, identity: RENAMED });
      return repository;
    }

    test("keeps the old name in that product", () => {
      taken();

      expect(fullNamesOf("p")).toEqual(["acme/new", "acme/old"]);
    });

    test("records no result on the row that kept the old name", () => {
      expect(taken().findRepository("p", "acme/old")?.lastCheck).toBeNull();
    });

    test("records the result on the renamed row of another product", () => {
      expect(taken().findRepository("q", "acme/new")?.lastCheck).toEqual(OK);
    });

    test("leaves the result of the other repository alone", () => {
      expect(taken().findRepository("p", "acme/new")?.lastCheck).toBeNull();
    });
  });

  test("clears an earlier result on the row that kept the old name", () => {
    const repository = registeredTwice();
    repository.addRepository(repositoryOf("p", "acme/new", "other", "R_2"));
    repository.recordRepositoryCheck("rp", {
      check: { result: "no_push", checkedAt: CHECKED_AT },
      identity: null,
    });

    repository.recordRepositoryCheck("rp", { check: OK, identity: RENAMED });

    expect(repository.findRepository("p", "acme/old")?.lastCheck).toBeNull();
  });

  test("leaves the other rows alone for a repository that is gone", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.addRepository(repositoryOf("p", "acme/web", "r", "R_1"));

    repository.recordRepositoryCheck("gone", {
      check: { result: "not_found", checkedAt: CHECKED_AT },
      identity: null,
    });

    expect(repository.findRepository("p", "acme/web")?.lastCheck).toBeNull();
  });
});

describe("removeRepository with work items", () => {
  // p に acme/blog と acme/api を登録し、acme/blog を選んだ作業項目 w を足した保存先を返す。
  function withItem(deleted = false) {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.addRepository(repositoryOf("p", "acme/blog", "r"));
    repository.addRepository(repositoryOf("p", "acme/api", "a"));
    const items = createSqliteWorkItemRepository(db);
    items.add(workItemOf("w", "p", "acme/blog"));
    if (deleted) items.markDeleted("w", DELETED_AT);
    return repository;
  }

  test("asks to confirm when a waiting item uses the repository", () => {
    expect(withItem().removeRepository("p", "r", false)).toEqual({
      kind: "confirm_required",
      workItemCount: 1,
    });
  });

  test("keeps the repository while asking to confirm", () => {
    withItem().removeRepository("p", "r", false);

    expect(fullNamesOf("p")).toEqual(["acme/api", "acme/blog"]);
  });

  test("removes the repository once confirmed", () => {
    expect(withItem().removeRepository("p", "r", true)).toEqual({
      kind: "removed",
    });
  });

  test("refuses while a running item uses the repository", () => {
    const repository = withItem();
    db.update(workItems).set({ status: "running" }).run();

    expect(repository.removeRepository("p", "r", true)).toEqual({
      kind: "in_use",
    });
  });

  // w に、指定の結果の実行を、古い順に足す。開始の時刻を1分ずつずらす。
  function withRuns(results: readonly string[]) {
    const store = createSqliteRunRepository(db);
    results.forEach((result, index) => {
      const id = `run-${index + 1}`;
      store.add({
        extensionRepository: null,
        extensionSha: null,
        id,
        workItemId: "w",
        attempt: index + 1,
        repository: "acme/blog",
        branch: `feature/afk-1-${index + 1}`,
        startedAt: new Date(CREATED_AT.getTime() + index * 60_000),
      });
      db.update(runs).set({ result }).where(eq(runs.id, id)).run();
    });
  }

  test.each<[string, readonly string[], "in_use" | "removed"]>([
    ["latest run canceled", ["failed", "canceled"], "in_use"],
    ["latest run failed", ["canceled", "failed"], "removed"],
  ])(
    "decides by the latest run of a canceled item (%s)",
    (_case, results, expected) => {
      const repository = withItem();
      db.update(workItems).set({ status: "canceled" }).run();
      withRuns(results);

      expect(repository.removeRepository("p", "r", true).kind).toBe(expected);
    },
  );

  test.each<[string, string, "in_use" | "removed"]>([
    ["the pull request was closed", "pr_closed", "removed"],
    ["a newer item reviews the pull request", "pr_taken", "removed"],
    ["the person canceled it", "cancel", "in_use"],
  ])(
    "decides by the reason of the last cancel (%s)",
    (_case, reason, expected) => {
      const repository = withItem();
      db.update(workItems).set({ status: "canceled" }).run();
      withRuns(["canceled"]);
      db.insert(workItemStatusChanges)
        .values({
          workItemId: "w",
          fromStatus: "running",
          toStatus: "canceled",
          changedAt: CREATED_AT,
          reason,
          actor: "factory",
        })
        .run();

      expect(repository.removeRepository("p", "r", true).kind).toBe(expected);
    },
  );

  test("decides by the latest run that creates the pull request, not by a newer revision run", () => {
    const repository = withItem();
    db.update(workItems).set({ status: "canceled" }).run();
    withRuns(["canceled", "succeeded"]);
    db.update(runs)
      .set({ originRunId: "run-1" })
      .where(eq(runs.id, "run-2"))
      .run();

    expect(repository.removeRepository("p", "r", true).kind).toBe("in_use");
  });

  describe("an item canceled while it waited for input", () => {
    // 失敗で終えた実行 run-1 の止まりを、開いたまま(または閉じて)足す。
    function withStop(closedAt: Date | null) {
      const repository = withItem();
      db.update(workItems).set({ status: "canceled" }).run();
      withRuns(["failed"]);
      db.insert(inputRequests)
        .values({
          id: "input-1",
          workItemId: "w",
          runId: "run-1",
          failureKind: "checks_failed",
          facts: "{}",
          agentMessageTruncated: false,
          askedAt: CREATED_AT,
          closedAt,
        })
        .run();
      return repository;
    }

    test("keeps the repository while the stop is open", () => {
      expect(withStop(null).removeRepository("p", "r", true).kind).toBe(
        "in_use",
      );
    });

    test("lets the repository go once the stop was closed", () => {
      expect(withStop(CREATED_AT).removeRepository("p", "r", true).kind).toBe(
        "removed",
      );
    });
  });

  test("stops at a run row with an unknown result", () => {
    const repository = withItem();
    db.update(workItems).set({ status: "canceled" }).run();
    withRuns(["lost"]);

    expect(() => repository.removeRepository("p", "r", true)).toThrow(
      "Invalid work item row w: latest run result invalid_value",
    );
  });

  test("pins an item that used the only repository without choosing it", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.addRepository(repositoryOf("p", "acme/blog", "r"));
    createSqliteWorkItemRepository(db).add(workItemOf("w", "p"));

    repository.removeRepository("p", "r", true);

    expect(rawItemOf("w")?.repository).toBe("acme/blog");
  });

  test("keeps the update time of a pinned item", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.addRepository(repositoryOf("p", "acme/blog", "r"));
    createSqliteWorkItemRepository(db).add(workItemOf("w", "p"));

    repository.removeRepository("p", "r", true);

    expect(rawItemOf("w")?.updatedAt).toEqual(CREATED_AT);
  });

  test("renames the pinned name once the restored repository is renamed", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.addRepository(repositoryOf("p", "acme/blog", "r", "R_1"));
    createSqliteWorkItemRepository(db).add(workItemOf("w", "p"));
    repository.removeRepository("p", "r", true);
    repository.addRepository(repositoryOf("p", "acme/blog", "r2", "R_1"));

    repository.recordRepositoryCheck("r2", {
      check: { result: "ok", checkedAt: CHECKED_AT },
      identity: { githubId: "R_1", fullName: "acme/blog-next" },
    });

    expect(rawItemOf("w")?.repository).toBe("acme/blog-next");
  });

  test("does not count a deleted work item", () => {
    expect(withItem(true).removeRepository("p", "r", false)).toEqual({
      kind: "removed",
    });
  });

  test("stops at a work item row with an unknown status", () => {
    const repository = withItem();
    db.update(workItems).set({ status: "lost" }).run();

    expect(() => repository.removeRepository("p", "r", false)).toThrow(
      "Invalid work item row w: status invalid_value",
    );
  });
});

describe("listRegisteredRepositories", () => {
  test("lists the repositories of live products by name, ignoring case", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p1"));
    repository.add(product("p2"));
    repository.add(product("p3"));
    repository.addRepository(repositoryOf("p1", "acme/web"));
    repository.addRepository(repositoryOf("p2", "Acme/api"));
    repository.addRepository(repositoryOf("p3", "acme/old"));
    repository.markDeleted("p3", DELETED_AT);

    expect(
      repository.listRegisteredRepositories().map((row) => row.fullName),
    ).toEqual(["Acme/api", "acme/web"]);
  });

  test("lists the same repository of two products by row ID", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p1"));
    repository.add(product("p2"));
    repository.addRepository(repositoryOf("p2", "acme/web", "b"));
    repository.addRepository(repositoryOf("p1", "acme/web", "a"));

    expect(
      repository.listRegisteredRepositories().map((row) => row.id),
    ).toEqual(["a", "b"]);
  });
});

const EXTENSION = { fullName: "acme/blog-kit", githubId: "R_kit" };
const OTHER_EXTENSION = { fullName: "acme/other", githubId: "R_other" };

describe("the extension repository", () => {
  test("is empty on a new product", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));

    expect(repository.findById("p")?.extension).toBeNull();
  });

  test("is shown on the product once set", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.setExtension("p", EXTENSION);

    expect(repository.findById("p")?.extension).toEqual(EXTENSION);
  });

  test("returns set after setting", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));

    expect(repository.setExtension("p", EXTENSION)).toBe("set");
  });

  test("replaces the earlier extension repository", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.setExtension("p", EXTENSION);
    repository.setExtension("p", OTHER_EXTENSION);

    expect(repository.findById("p")?.extension).toEqual(OTHER_EXTENSION);
  });

  test("lets two products share one extension repository", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.add(product("q"));
    repository.setExtension("p", EXTENSION);

    expect(repository.setExtension("q", EXTENSION)).toBe("set");
  });

  test("is not set on a deleted product", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.markDeleted("p", DELETED_AT);

    expect(repository.setExtension("p", EXTENSION)).toBe("product_not_found");
  });

  test("is not set on an unknown product", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });

    expect(repository.setExtension("p", EXTENSION)).toBe("product_not_found");
  });

  test("refuses a work repository of any product by its GitHub id", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.add(product("q"));
    repository.addRepository(
      repositoryOf("q", "acme/renamed", "r", EXTENSION.githubId),
    );

    expect(repository.setExtension("p", EXTENSION)).toBe(
      "registered_as_work_repository",
    );
  });

  test("refuses a work repository without an id by its name in any case", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.addRepository(repositoryOf("p", "Acme/Blog-Kit"));

    expect(repository.setExtension("p", EXTENSION)).toBe(
      "registered_as_work_repository",
    );
  });

  test("refuses a work repository of a deleted product", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.add(product("q"));
    repository.addRepository(
      repositoryOf("q", EXTENSION.fullName, "r", EXTENSION.githubId),
    );
    repository.markDeleted("q", DELETED_AT);

    expect(repository.setExtension("p", EXTENSION)).toBe(
      "registered_as_work_repository",
    );
  });

  test("keeps the earlier extension repository when it refuses", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.setExtension("p", EXTENSION);
    repository.addRepository(repositoryOf("p", "acme/web", "r", "R_web"));

    repository.setExtension("p", { fullName: "acme/web", githubId: "R_web" });

    expect(repository.findById("p")?.extension).toEqual(EXTENSION);
  });

  test("clears the extension repository", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.setExtension("p", EXTENSION);

    repository.clearExtension("p", EXTENSION.githubId);

    expect(repository.findById("p")?.extension).toBeNull();
  });

  test("returns cleared after clearing", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.setExtension("p", EXTENSION);

    expect(repository.clearExtension("p", EXTENSION.githubId)).toBe("cleared");
  });

  test("returns changed when another repository is linked now", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.setExtension("p", OTHER_EXTENSION);

    expect(repository.clearExtension("p", EXTENSION.githubId)).toBe("changed");
  });

  test("keeps another repository that is linked now", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.setExtension("p", OTHER_EXTENSION);

    repository.clearExtension("p", EXTENSION.githubId);

    expect(repository.findById("p")?.extension).toEqual(OTHER_EXTENSION);
  });

  test("returns changed when clearing a product that has none", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));

    expect(repository.clearExtension("p", EXTENSION.githubId)).toBe("changed");
  });

  test("returns product_not_found when clearing a deleted product", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.setExtension("p", EXTENSION);
    repository.markDeleted("p", DELETED_AT);

    expect(repository.clearExtension("p", EXTENSION.githubId)).toBe(
      "product_not_found",
    );
  });

  test("sets the repository when it is set only if empty and nothing is linked", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));

    expect(repository.setExtension("p", EXTENSION, { ifEmpty: true })).toBe(
      "set",
    );
  });

  test("returns occupied when it is set only if empty and another is linked", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.setExtension("p", OTHER_EXTENSION);

    expect(repository.setExtension("p", EXTENSION, { ifEmpty: true })).toBe(
      "occupied",
    );
  });

  test("keeps the linked repository when it is occupied", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.setExtension("p", OTHER_EXTENSION);

    repository.setExtension("p", EXTENSION, { ifEmpty: true });

    expect(repository.findById("p")?.extension).toEqual(OTHER_EXTENSION);
  });

  test("sets again when it is set only if empty and the same one is linked", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.setExtension("p", EXTENSION);

    expect(repository.setExtension("p", EXTENSION, { ifEmpty: true })).toBe(
      "set",
    );
  });

  test("keeps the extension repository of a deleted product it does not clear", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.setExtension("p", EXTENSION);
    repository.markDeleted("p", DELETED_AT);

    repository.clearExtension("p", EXTENSION.githubId);

    expect(repository.listExtensionRepositories()).toEqual([EXTENSION]);
  });

  test("comes back with a restored product", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.setExtension("p", EXTENSION);
    repository.markDeleted("p", DELETED_AT);

    repository.restore("p");

    expect(repository.findById("p")?.extension).toEqual(EXTENSION);
  });

  test("goes away with a purged product", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.setExtension("p", EXTENSION);
    repository.markDeleted("p", DELETED_AT);

    repository.purgeDeletedBefore(DELETED_AT.getTime(), "factory");

    expect(repository.listExtensionRepositories()).toEqual([]);
  });

  test("stops at a row with only one of the two columns", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    db.update(products)
      .set({ extensionFullName: "acme/blog-kit" })
      .where(eq(products.id, "p"))
      .run();

    expect(() => repository.findById("p")).toThrow(
      "Invalid product row p: extension invalid_value",
    );
  });
});

describe("addRepository next to the extension repositories", () => {
  test("refuses the extension repository of another product by its GitHub id", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.add(product("q"));
    repository.setExtension("q", EXTENSION);

    expect(
      repository.addRepository(
        repositoryOf("p", "acme/renamed", "r", EXTENSION.githubId),
      ),
    ).toBe("registered_as_extension");
  });

  test("refuses the extension repository of the same product", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.setExtension("p", EXTENSION);

    expect(
      repository.addRepository(
        repositoryOf("p", EXTENSION.fullName, "r", EXTENSION.githubId),
      ),
    ).toBe("registered_as_extension");
  });

  test("refuses the extension repository of a deleted product", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.add(product("q"));
    repository.setExtension("q", EXTENSION);
    repository.markDeleted("q", DELETED_AT);

    expect(
      repository.addRepository(
        repositoryOf("p", EXTENSION.fullName, "r", EXTENSION.githubId),
      ),
    ).toBe("registered_as_extension");
  });

  test("refuses a repository without an id by its name in any case", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.setExtension("p", EXTENSION);

    expect(repository.addRepository(repositoryOf("p", "ACME/Blog-Kit"))).toBe(
      "registered_as_extension",
    );
  });

  test("does not write the refused repository", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.setExtension("p", EXTENSION);

    repository.addRepository(
      repositoryOf("p", EXTENSION.fullName, "r", EXTENSION.githubId),
    );

    expect(countRows(repositories)).toBe(0);
  });

  test("registers a repository once its product stopped using it as the extension", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.setExtension("p", EXTENSION);
    repository.clearExtension("p", EXTENSION.githubId);

    expect(
      repository.addRepository(
        repositoryOf("p", EXTENSION.fullName, "r", EXTENSION.githubId),
      ),
    ).toBe("added");
  });
});

describe("listLiveExtensions", () => {
  test("lists the extensions of the live products, one per product", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.add(product("q"));
    repository.add(product("none"));
    repository.setExtension("p", EXTENSION);
    repository.setExtension("q", EXTENSION);

    expect(repository.listLiveExtensions()).toEqual([EXTENSION, EXTENSION]);
  });

  test("leaves out the extension of a deleted product", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.setExtension("p", EXTENSION);
    repository.markDeleted("p", DELETED_AT);

    expect(repository.listLiveExtensions()).toEqual([]);
  });
});

describe("renameExtension", () => {
  const RENAMED = { fullName: "acme/blog-kit-new", githubId: "R_kit" };

  test("writes the new name to every product that links the id, live or deleted", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.add(product("q"));
    repository.setExtension("p", EXTENSION);
    repository.setExtension("q", EXTENSION);
    repository.markDeleted("q", DELETED_AT);

    repository.renameExtension("R_kit", RENAMED.fullName, "factory");

    expect(repository.listExtensionRepositories()).toEqual([RENAMED, RENAMED]);
  });

  test("leaves the extension of another id alone", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.setExtension("p", OTHER_EXTENSION);

    repository.renameExtension("R_kit", RENAMED.fullName, "factory");

    expect(repository.listExtensionRepositories()).toEqual([OTHER_EXTENSION]);
  });

  test("leaves a product without an extension without one", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));

    repository.renameExtension("R_kit", RENAMED.fullName, "factory");

    expect(repository.findById("p")?.extension).toBeNull();
  });
});

describe("listExtensionRepositories and listWorkRepositories", () => {
  test("lists the extension repositories of every product, deleted ones included", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.add(product("q"));
    repository.add(product("none"));
    repository.setExtension("p", EXTENSION);
    repository.setExtension("q", OTHER_EXTENSION);
    repository.markDeleted("q", DELETED_AT);

    expect(repository.listExtensionRepositories()).toEqual([
      EXTENSION,
      OTHER_EXTENSION,
    ]);
  });

  test("lists the work repositories of every product, deleted ones included", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("p"));
    repository.add(product("q"));
    repository.addRepository(repositoryOf("p", "acme/web", "a", "R_web"));
    repository.addRepository(repositoryOf("q", "acme/api"));
    repository.markDeleted("q", DELETED_AT);

    expect(repository.listWorkRepositories()).toEqual([
      { fullName: "acme/api", githubId: null },
      { fullName: "acme/web", githubId: "R_web" },
    ]);
  });
});

describe("the issue label prefix", () => {
  test("reads null for a product that has none", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("a"));

    expect(repository.listLabeledProducts()[0]?.issueLabelPrefix).toBeNull();
  });

  test("reads the prefix that was set", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("a"));
    repository.setIssueLabelPrefix("a", "blog");

    expect(repository.listLabeledProducts()[0]?.issueLabelPrefix).toBe("blog");
  });

  test("reads null again after the prefix is cleared", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("a"));
    repository.setIssueLabelPrefix("a", "blog");
    repository.setIssueLabelPrefix("a", null);

    expect(repository.listLabeledProducts()[0]?.issueLabelPrefix).toBeNull();
  });

  test("returns set for a live product", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("a"));

    expect(repository.setIssueLabelPrefix("a", "blog")).toBe("set");
  });

  test("returns not_found for a product that does not exist", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });

    expect(repository.setIssueLabelPrefix("missing", "blog")).toBe("not_found");
  });

  test("returns not_found for a deleted product", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("a"));
    repository.markDeleted("a", DELETED_AT);

    expect(repository.setIssueLabelPrefix("a", "blog")).toBe("not_found");
  });

  test("leaves the update time of the product as it is", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("a"));
    repository.setIssueLabelPrefix("a", "blog");

    expect(repository.findById("a")?.updatedAt).toEqual(CREATED_AT);
  });

  test("still reads the product when the stored prefix is invalid", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("a"));
    db.run(sql`UPDATE products SET issue_label_prefix = 'Blog' WHERE id = 'a'`);

    expect(repository.findById("a")?.id).toBe("a");
  });

  test("still lists the product when the stored prefix is invalid", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("a"));
    db.run(sql`UPDATE products SET issue_label_prefix = 'Blog' WHERE id = 'a'`);

    expect(repository.list().map((item) => item.id)).toEqual(["a"]);
  });
});

describe("listLabeledProducts", () => {
  test("returns the live products in the order they were made, with their repositories", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("a", "A", CREATED_AT));
    repository.add(product("b", "B", LATER));
    repository.setIssueLabelPrefix("b", "blog");
    repository.addRepository(repositoryOf("a", "acme/web", "r1", "R_1"));
    repository.addRepository(repositoryOf("b", "acme/web", "r2"));

    expect(repository.listLabeledProducts()).toEqual([
      {
        id: "a",
        name: "A",
        issueLabelPrefix: null,
        repositories: [{ fullName: "acme/web", githubId: "R_1" }],
      },
      {
        id: "b",
        name: "B",
        issueLabelPrefix: "blog",
        repositories: [{ fullName: "acme/web", githubId: null }],
      },
    ]);
  });

  test("returns a product without repositories", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("a"));

    expect(repository.listLabeledProducts()[0]?.repositories).toEqual([]);
  });

  test("leaves out a deleted product", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("a"));
    repository.add(product("b", "B", LATER));
    repository.markDeleted("b", DELETED_AT);

    expect(repository.listLabeledProducts().map((item) => item.id)).toEqual([
      "a",
    ]);
  });

  test("throws for a row with an invalid prefix", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("a"));
    db.run(sql`UPDATE products SET issue_label_prefix = 'Blog' WHERE id = 'a'`);

    expect(() => repository.listLabeledProducts()).toThrow(
      "Invalid product row a: issueLabelPrefix invalid_value",
    );
  });

  test("throws for a row with an empty prefix instead of reading it as NULL", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("a"));
    db.run(sql`UPDATE products SET issue_label_prefix = '' WHERE id = 'a'`);

    expect(() => repository.listLabeledProducts()).toThrow(
      "Invalid product row a: issueLabelPrefix required",
    );
  });
});

describe("listIntakeProducts", () => {
  test("returns the products that listLabeledProducts returns", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("a", "A", CREATED_AT));
    repository.add(product("b", "B", LATER));
    repository.setIssueLabelPrefix("b", "blog");
    repository.addRepository(repositoryOf("a", "acme/web", "r1", "R_1"));

    expect(repository.listIntakeProducts()).toEqual({
      products: repository.listLabeledProducts(),
      unreadable: [],
    });
  });

  test("leaves out a product with an invalid prefix and names it", () => {
    const repository = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    repository.add(product("a", "A", CREATED_AT));
    repository.add(product("b", "B", LATER));
    db.run(sql`UPDATE products SET issue_label_prefix = 'Blog' WHERE id = 'a'`);

    expect(repository.listIntakeProducts()).toEqual({
      products: [
        { id: "b", name: "B", issueLabelPrefix: null, repositories: [] },
      ],
      unreadable: [
        {
          id: "a",
          name: "A",
          reason: "Invalid product row a: issueLabelPrefix invalid_value",
        },
      ],
    });
  });
});

describe("run limits", () => {
  function repositoryForLimits() {
    return createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
  }

  test("lets a new product follow the factory for both limits", () => {
    const repository = repositoryForLimits();
    repository.add(product("p"));

    expect(repository.findRunLimits("p")).toEqual({
      timeLimitMinutes: null,
      budgetUsd: null,
    });
  });

  test("answers undefined when the product row is missing", () => {
    expect(repositoryForLimits().findRunLimits("missing")).toBeUndefined();
  });

  test("keeps the other limit when only one is set", () => {
    const repository = repositoryForLimits();
    repository.add(product("p"));
    repository.setRunLimits("p", { timeLimitMinutes: 30, budgetUsd: 4.5 });

    const written = repository.setRunLimits("p", { budgetUsd: null });

    expect([written, repository.findRunLimits("p")]).toEqual([
      "set",
      { timeLimitMinutes: 30, budgetUsd: null },
    ]);
  });

  test("still reads the limits of a deleted product", () => {
    const repository = repositoryForLimits();
    repository.add(product("p"));
    repository.setRunLimits("p", { budgetUsd: 4.5 });
    repository.markDeleted("p", DELETED_AT);

    expect(repository.findRunLimits("p")).toEqual({
      timeLimitMinutes: null,
      budgetUsd: 4.5,
    });
  });

  test("answers not_found and writes nothing for a deleted product", () => {
    const repository = repositoryForLimits();
    repository.add(product("p"));
    repository.markDeleted("p", DELETED_AT);

    const written = repository.setRunLimits("p", { budgetUsd: 4.5 });

    expect([written, repository.findRunLimits("p")?.budgetUsd]).toEqual([
      "not_found",
      null,
    ]);
  });

  test("throws with the id for a stored value that is not positive", () => {
    const repository = repositoryForLimits();
    repository.add(product("p"));
    db.update(products).set({ budgetUsd: 0 }).where(eq(products.id, "p")).run();

    expect(() => repository.findRunLimits("p")).toThrow("p");
  });
});
