import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq, sql } from "drizzle-orm";

import type { ProductValues } from "@/server/domain/product";
import type { NewRepository } from "@/server/domain/repository";
import type { NewWorkItem } from "@/server/domain/work-item";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import {
  products,
  repositories,
  workItems,
} from "@/server/infrastructure/db/schema";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";

const CREATED_AT = new Date("2026-12-01T09:00:00.123Z");
const LATER = new Date("2026-12-01T10:00:00.456Z");
const DELETED_AT = new Date("2026-12-02T09:00:00.000Z");
const THRESHOLD = new Date("2026-11-02T09:00:00.000Z");

let db: AppDatabase;

beforeEach(() => {
  db = openDatabase(":memory:");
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
): NewRepository {
  return { id, productId, fullName, createdAt: CREATED_AT };
}

function listIds(): string[] {
  return createSqliteProductRepository(db)
    .list()
    .map((summary) => summary.id);
}

function fullNamesOf(id: string): string[] | undefined {
  return createSqliteProductRepository(db)
    .findById(id)
    ?.repositories.map((repository) => repository.fullName);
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
  const repository = createSqliteProductRepository(db);
  for (const id of ["before", "at", "after", "alive"]) {
    repository.add(product(id));
    repository.addRepository(repositoryOf(id, "acme/app"));
  }
  repository.markDeleted("before", new Date(THRESHOLD.getTime() - 1));
  repository.markDeleted("at", THRESHOLD);
  repository.markDeleted("after", new Date(THRESHOLD.getTime() + 1));
  return repository;
}

function workItemOf(id: string, productId: string | null): NewWorkItem {
  return {
    id,
    title: `Title of ${id}`,
    kind: "feature",
    description: "",
    status: "todo",
    productId,
    repository: null,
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
    const repository = createSqliteProductRepository(db);

    repository.add(product("p"));

    expect(repository.findById("p")).toEqual({
      ...product("p"),
      repositories: [],
      workItemCount: 0,
    });
  });

  test("returns added for a new product", () => {
    const repository = createSqliteProductRepository(db);

    expect(repository.add(product("p"))).toBe("added");
  });

  test("rejects a second alive product with the same name", () => {
    const repository = createSqliteProductRepository(db);
    repository.add(product("p", "ブログ"));

    expect(repository.add(product("q", "ブログ"))).toBe("name_taken");
  });

  test("tells names apart by case", () => {
    const repository = createSqliteProductRepository(db);
    repository.add(product("p", "blog"));

    expect(repository.add(product("q", "Blog"))).toBe("added");
  });

  test("allows the name of a deleted product", () => {
    const repository = createSqliteProductRepository(db);
    repository.add(product("p", "ブログ"));
    repository.markDeleted("p", DELETED_AT);

    expect(repository.add(product("q", "ブログ"))).toBe("added");
  });

  test("rethrows a write error other than a name conflict", () => {
    const repository = createSqliteProductRepository(db);
    repository.add(product("p", "ブログ"));

    expect(() => repository.add(product("p", "日記"))).toThrow(
      "UNIQUE constraint failed: products.id",
    );
  });

  test("lists the alive products in the order they were created", () => {
    const repository = createSqliteProductRepository(db);
    repository.add(product("b", "B", CREATED_AT));
    repository.add(product("a", "A", LATER));

    expect(listIds()).toEqual(["b", "a"]);
  });

  test("lists products created at the same time in id order", () => {
    const repository = createSqliteProductRepository(db);
    repository.add(product("b", "B"));
    repository.add(product("a", "A"));

    expect(listIds()).toEqual(["a", "b"]);
  });

  test("lists each product by its id, name, and repositories", () => {
    const repository = createSqliteProductRepository(db);
    repository.add(product("p", "ブログ"));

    expect(repository.list()).toEqual([
      { id: "p", name: "ブログ", repositories: [] },
    ]);
  });

  test("lists the repositories of each product in the order of findById", () => {
    const repository = createSqliteProductRepository(db);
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
    const repository = createSqliteProductRepository(db);
    repository.add(product("p"));
    repository.markDeleted("p", DELETED_AT);

    expect(listIds()).toEqual([]);
  });

  test("finds nothing for a deleted product", () => {
    const repository = createSqliteProductRepository(db);
    repository.add(product("p"));
    repository.markDeleted("p", DELETED_AT);

    expect(repository.findById("p")).toBeUndefined();
  });

  test("stops at a row with a broken time", () => {
    const repository = createSqliteProductRepository(db);
    repository.add(product("p"));
    db.run(sql`UPDATE products SET created_at = 'not a time'`);

    expect(() => repository.findById("p")).toThrow(
      "Invalid product row p: createdAt invalid_value",
    );
  });

  test("renames a product with the update time", () => {
    const repository = createSqliteProductRepository(db);
    repository.add(product("p", "ブログ"));

    repository.rename("p", "日記", LATER);

    expect(repository.findById("p")).toMatchObject({
      name: "日記",
      createdAt: CREATED_AT,
      updatedAt: LATER,
    });
  });

  test("returns renamed after renaming", () => {
    const repository = createSqliteProductRepository(db);
    repository.add(product("p", "ブログ"));

    expect(repository.rename("p", "日記", LATER)).toBe("renamed");
  });

  test("does not rename a deleted product", () => {
    const repository = createSqliteProductRepository(db);
    repository.add(product("p", "ブログ"));
    repository.markDeleted("p", DELETED_AT);

    expect(repository.rename("p", "日記", LATER)).toBe("not_found");
  });

  test("rejects a rename to the name of another alive product", () => {
    const repository = createSqliteProductRepository(db);
    repository.add(product("p", "ブログ"));
    repository.add(product("q", "日記"));

    expect(repository.rename("q", "ブログ", LATER)).toBe("name_taken");
  });

  test("marks an alive product as deleted", () => {
    const repository = createSqliteProductRepository(db);
    repository.add(product("p"));

    expect(repository.markDeleted("p", DELETED_AT)).toBe(true);
  });

  test("does not mark a product twice", () => {
    const repository = createSqliteProductRepository(db);
    repository.add(product("p"));
    repository.markDeleted("p", DELETED_AT);

    expect(repository.markDeleted("p", DELETED_AT)).toBe(false);
  });

  test("restores a deleted product", () => {
    const repository = createSqliteProductRepository(db);
    repository.add(product("p"));
    repository.markDeleted("p", DELETED_AT);

    repository.restore("p");

    expect(listIds()).toEqual(["p"]);
  });

  test("returns restored for an alive product", () => {
    const repository = createSqliteProductRepository(db);
    repository.add(product("p"));

    expect(repository.restore("p")).toBe("restored");
  });

  test("returns not_found when restoring an unknown product", () => {
    const repository = createSqliteProductRepository(db);

    expect(repository.restore("x")).toBe("not_found");
  });

  test("does not restore a product whose name is taken", () => {
    const repository = createSqliteProductRepository(db);
    repository.add(product("p", "ブログ"));
    repository.markDeleted("p", DELETED_AT);
    repository.add(product("q", "ブログ"));

    expect(repository.restore("p")).toBe("name_taken");
  });

  test("registers a repository to an alive product", () => {
    const repository = createSqliteProductRepository(db);
    repository.add(product("p"));

    expect(repository.addRepository(repositoryOf("p", "acme/blog"))).toBe(
      "added",
    );
  });

  test("shows the registered repository on the product", () => {
    const repository = createSqliteProductRepository(db);
    repository.add(product("p"));
    repository.addRepository(repositoryOf("p", "acme/blog", "r"));

    expect(repository.findById("p")?.repositories).toEqual([
      { id: "r", fullName: "acme/blog" },
    ]);
  });

  test("does not register a repository to a deleted product", () => {
    const repository = createSqliteProductRepository(db);
    repository.add(product("p"));
    repository.markDeleted("p", DELETED_AT);

    expect(repository.addRepository(repositoryOf("p", "acme/blog"))).toBe(
      "product_not_found",
    );
  });

  test("rejects the same repository twice on one product", () => {
    const repository = createSqliteProductRepository(db);
    repository.add(product("p"));
    repository.addRepository(repositoryOf("p", "acme/blog", "r1"));

    expect(repository.addRepository(repositoryOf("p", "acme/blog", "r2"))).toBe(
      "already_registered",
    );
  });

  test("registers one repository to two products", () => {
    const repository = createSqliteProductRepository(db);
    repository.add(product("p"));
    repository.add(product("q"));
    repository.addRepository(repositoryOf("p", "acme/blog"));

    expect(repository.addRepository(repositoryOf("q", "acme/blog"))).toBe(
      "added",
    );
  });

  test("orders the repositories by name without regard to case", () => {
    const repository = createSqliteProductRepository(db);
    repository.add(product("p"));
    repository.addRepository(repositoryOf("p", "Zeta/app"));
    repository.addRepository(repositoryOf("p", "acme/web"));
    repository.addRepository(repositoryOf("p", "acme/api"));

    expect(fullNamesOf("p")).toEqual(["acme/api", "acme/web", "Zeta/app"]);
  });

  test("orders repositories that differ only in case by case", () => {
    const repository = createSqliteProductRepository(db);
    repository.add(product("p"));
    repository.addRepository(repositoryOf("p", "acme/app"));
    repository.addRepository(repositoryOf("p", "acme/App"));

    expect(fullNamesOf("p")).toEqual(["acme/App", "acme/app"]);
  });

  test("removes a repository of the product", () => {
    const repository = createSqliteProductRepository(db);
    repository.add(product("p"));
    repository.addRepository(repositoryOf("p", "acme/blog", "r"));

    repository.removeRepository("p", "r");

    expect(fullNamesOf("p")).toEqual([]);
  });

  test("returns true after removing a repository", () => {
    const repository = createSqliteProductRepository(db);
    repository.add(product("p"));
    repository.addRepository(repositoryOf("p", "acme/blog", "r"));

    expect(repository.removeRepository("p", "r")).toBe(true);
  });

  test("does not remove a repository of another product", () => {
    const repository = createSqliteProductRepository(db);
    repository.add(product("p"));
    repository.add(product("q"));
    repository.addRepository(repositoryOf("p", "acme/blog", "r"));

    expect(repository.removeRepository("q", "r")).toBe(false);
  });

  test("does not remove a repository of a deleted product", () => {
    const repository = createSqliteProductRepository(db);
    repository.add(product("p"));
    repository.addRepository(repositoryOf("p", "acme/blog", "r"));
    repository.markDeleted("p", DELETED_AT);

    expect(repository.removeRepository("p", "r")).toBe(false);
  });

  test("refuses to delete a product row that still has repositories", () => {
    const repository = createSqliteProductRepository(db);
    repository.add(product("p"));
    repository.addRepository(repositoryOf("p", "acme/blog"));

    // `db.run` は SQLite のエラーを包んで文を変えるので、包まないクエリビルダーで消す。
    expect(() => db.delete(products).where(eq(products.id, "p")).run()).toThrow(
      "FOREIGN KEY constraint failed",
    );
  });

  test("refuses to delete a product row that still has work items", () => {
    const repository = createSqliteProductRepository(db);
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

    repository.purgeDeletedBefore(THRESHOLD.getTime());

    expect(countRows(products)).toBe(2);
  });

  test("counts the alive work items of the product", () => {
    const repository = createSqliteProductRepository(db);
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

      repository.purgeDeletedBefore(THRESHOLD.getTime());

      expect(rawProductIdOf("w")).toBeNull();
    },
  );

  test("keeps the update time of the work items it makes undecided", () => {
    const repository = deletedAroundThreshold();
    const items = createSqliteWorkItemRepository(db);
    items.add(workItemOf("w", "before"));

    repository.purgeDeletedBefore(THRESHOLD.getTime());

    expect(items.findById("w")?.updatedAt).toEqual(CREATED_AT);
  });

  test("keeps the product of the work items of a product it does not purge", () => {
    const repository = deletedAroundThreshold();
    createSqliteWorkItemRepository(db).add(workItemOf("w", "after"));

    repository.purgeDeletedBefore(THRESHOLD.getTime());

    expect(rawProductIdOf("w")).toBe("after");
  });

  test("purges the repositories of the purged products", () => {
    const repository = deletedAroundThreshold();

    repository.purgeDeletedBefore(THRESHOLD.getTime());

    expect(countRows(repositories)).toBe(2);
  });

  test("returns the number of purged products", () => {
    const repository = deletedAroundThreshold();

    expect(repository.purgeDeletedBefore(THRESHOLD.getTime())).toBe(2);
  });
});
