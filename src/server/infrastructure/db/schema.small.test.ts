import { describe, expect, test } from "bun:test";
import { getTableName, is } from "drizzle-orm";
import { getTableConfig, SQLiteColumn } from "drizzle-orm/sqlite-core";
import { acceptanceCriteria } from "@/server/infrastructure/db/schema";

describe("acceptanceCriteria", () => {
  test("refers to work_items and restricts deleting the parent", () => {
    const { foreignKeys } = getTableConfig(acceptanceCriteria);

    const references = foreignKeys.map((foreignKey) => ({
      table: getTableName(foreignKey.reference().foreignTable),
      onDelete: foreignKey.onDelete,
    }));

    expect(references).toEqual([{ table: "work_items", onDelete: "restrict" }]);
  });

  test("indexes the rows by work item and position", () => {
    const { indexes } = getTableConfig(acceptanceCriteria);

    const columns = indexes.map((index) =>
      index.config.columns.map((column) =>
        is(column, SQLiteColumn) ? column.name : "(expression)",
      ),
    );

    expect(columns).toEqual([["work_item_id", "position"]]);
  });
});
