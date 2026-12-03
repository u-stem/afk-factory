import { describe, expect, test } from "bun:test";

import { getTableName } from "drizzle-orm";
import { getTableConfig, SQLiteSyncDialect } from "drizzle-orm/sqlite-core";

import {
  githubOwners,
  products,
  repositories,
} from "@/server/infrastructure/db/schema";

// 表の定義のうち、生成したマイグレーションの差分に現れない決まりを確かめる。
// 決まりの理由は docs/database.md の「列と制約の決まり」にある。
describe("schema", () => {
  test("refers to the products from the repositories", () => {
    const { foreignKeys } = getTableConfig(repositories);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["products"]);
  });

  test("gives the foreign keys no ON DELETE action", () => {
    const { foreignKeys } = getTableConfig(repositories);

    expect(foreignKeys.map((key) => key.onDelete)).toEqual([undefined]);
  });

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

  test("makes the owner names unique ignoring case", () => {
    const dialect = new SQLiteSyncDialect();
    const { indexes } = getTableConfig(githubOwners);

    expect(
      indexes.map((index) =>
        index.config.columns.map(
          (column) => "queryChunks" in column && dialect.sqlToQuery(column).sql,
        ),
      ),
    ).toEqual([['lower("github_owners"."name")']]);
  });
});
