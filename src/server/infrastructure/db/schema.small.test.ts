import { describe, expect, test } from "bun:test";

import { getTableName, is, SQL } from "drizzle-orm";
import { getTableConfig, SQLiteSyncDialect } from "drizzle-orm/sqlite-core";

import {
  githubOwners,
  products,
  repositories,
  runs,
  workItems,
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

  test.each([
    ["repositories", repositories],
    ["work_items", workItems],
    ["runs", runs],
  ] as const)(
    "gives the foreign keys no ON DELETE action (%s)",
    (_case, table) => {
      const { foreignKeys } = getTableConfig(table);

      expect(foreignKeys.map((key) => key.onDelete)).toEqual([undefined]);
    },
  );

  test("embeds no values in the conditions of the partial indexes", () => {
    const dialect = new SQLiteSyncDialect();
    const { indexes } = getTableConfig(products);

    expect(
      indexes.map(
        (index) =>
          index.config.where && dialect.sqlToQuery(index.config.where).params,
      ),
    ).toEqual([[]]);
  });

  test("renders the owner name index on lower(name)", () => {
    const dialect = new SQLiteSyncDialect();
    const [index] = getTableConfig(githubOwners).indexes;
    const [column] = index?.config.columns ?? [];

    expect(is(column, SQL) && dialect.sqlToQuery(column).sql).toBe(
      'lower("github_owners"."name")',
    );
  });
});
