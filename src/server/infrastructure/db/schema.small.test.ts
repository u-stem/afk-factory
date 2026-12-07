import { describe, expect, test } from "bun:test";

import { getTableName } from "drizzle-orm";
import { getTableConfig, SQLiteSyncDialect } from "drizzle-orm/sqlite-core";

import {
  products,
  repositories,
  repositoryCiAcceptances,
  repositoryPreparations,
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

  test("refers to the products from the CI acceptances", () => {
    const { foreignKeys } = getTableConfig(repositoryCiAcceptances);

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
    ["repository_ci_acceptances", repositoryCiAcceptances, [undefined]],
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

  // 5秒ごとの状態の読み出しと15秒ごとの着手の確かめが引く索引。列の並びは、引き方(等しい列、並べる列の順)に合わせる。
  test.each([
    [
      "repository_preparations",
      repositoryPreparations,
      "repository_preparations_github_id_created_at_idx",
      ["github_id", "created_at", "id"],
    ],
    [
      "runs",
      runs,
      "runs_result_started_at_idx",
      ["result", "started_at", "id"],
    ],
    ["work_items", workItems, "work_items_status_idx", ["status"]],
  ] as const)(
    "indexes the columns the polled reads search by (%s)",
    (_case, table, name, columns) => {
      const index = getTableConfig(table).indexes.find(
        (entry) => entry.config.name === name,
      );

      expect(
        index?.config.columns.map((column) =>
          "name" in column ? column.name : undefined,
        ),
      ).toEqual([...columns]);
    },
  );
});
