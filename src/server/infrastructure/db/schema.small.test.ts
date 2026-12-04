import { describe, expect, test } from "bun:test";

import { getTableName, is, SQL } from "drizzle-orm";
import { getTableConfig, SQLiteSyncDialect } from "drizzle-orm/sqlite-core";

import {
  githubOwners,
  products,
  repositories,
  runs,
  workItems,
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";

// 表の定義のうち、生成したマイグレーションの差分に現れない決まりを確かめる。
// 決まりの理由は docs/development/database.md の「列と制約の決まり」にある。
describe("schema", () => {
  test("refers to the products from the repositories", () => {
    const { foreignKeys } = getTableConfig(repositories);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["products"]);
  });

  test("refers to the products from the work items", () => {
    const { foreignKeys } = getTableConfig(workItems);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["products"]);
  });

  test("refers to the work items from the runs", () => {
    const { foreignKeys } = getTableConfig(runs);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["work_items"]);
  });

  test("refers to the work items and the runs from the status changes", () => {
    const { foreignKeys } = getTableConfig(workItemStatusChanges);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["work_items", "runs"]);
  });

  test.each([
    ["repositories", repositories, [undefined]],
    ["work_items", workItems, [undefined]],
    ["runs", runs, [undefined]],
    ["work_item_status_changes", workItemStatusChanges, [undefined, undefined]],
  ] as const)(
    "gives the foreign keys no ON DELETE action (%s)",
    (_case, table, expected) => {
      const { foreignKeys } = getTableConfig(table);

      expect(foreignKeys.map((key) => key.onDelete)).toEqual([...expected]);
    },
  );

  test.each([
    ["products", products],
    ["repositories", repositories],
  ] as const)(
    "embeds no values in the conditions of the partial indexes (%s)",
    (_case, table) => {
      const dialect = new SQLiteSyncDialect();
      const { indexes } = getTableConfig(table);

      expect(
        indexes.map(
          (index) =>
            index.config.where && dialect.sqlToQuery(index.config.where).params,
        ),
      ).toEqual([[]]);
    },
  );

  test("renders the owner name index on lower(name)", () => {
    const dialect = new SQLiteSyncDialect();
    const [index] = getTableConfig(githubOwners).indexes;
    const [column] = index?.config.columns ?? [];

    expect(is(column, SQL) && dialect.sqlToQuery(column).sql).toBe(
      'lower("github_owners"."name")',
    );
  });
});
