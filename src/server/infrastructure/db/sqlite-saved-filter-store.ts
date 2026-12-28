import { asc, eq } from "drizzle-orm";

import type { SavedFilterStore } from "@/server/application/ports/saved-filter-store";
import type { WorkFilter } from "@/server/domain/work-filter";
import { parseJsonColumn } from "@/server/infrastructure/db/json-column";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { savedFilters } from "@/server/infrastructure/db/schema";

/**
 * SQLite に保存する `SavedFilterStore` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @param readFilter 列から読んだ値を、条件の並びとして読む関数。読めなければ undefined を返す。API が受ける形と同じ決まりで読むために、外から受ける。
 * @returns 保存したフィルターの保存先。
 */
export function createSqliteSavedFilterStore(
  db: AppDatabase,
  readFilter: (value: unknown) => WorkFilter | undefined,
): SavedFilterStore {
  // 名前のぶつかりは、書く前に探す。書き込むのは、このプロセスだけである。
  const isTaken = (name: string, id: string) =>
    db
      .select({ id: savedFilters.id })
      .from(savedFilters)
      .where(eq(savedFilters.name, name))
      .all()
      .some((row) => row.id !== id);

  return {
    list: () =>
      db
        .select()
        .from(savedFilters)
        .orderBy(asc(savedFilters.createdAt), asc(savedFilters.id))
        .all()
        .flatMap(({ id, name, filter: text }) => {
          const filter = readFilter(parseJsonColumn(text));
          if (filter !== undefined) return [{ id, name, filter }];
          console.error(`Unreadable saved filter ${id}`);
          return [];
        }),
    add({ filter, ...values }) {
      if (isTaken(values.name, values.id)) return "name_taken";
      db.insert(savedFilters)
        .values({ ...values, filter: JSON.stringify(filter) })
        .run();
      return "added";
    },
    update(id, { name, filter }) {
      if (name !== undefined && isTaken(name, id)) return "name_taken";
      const updated = db
        .update(savedFilters)
        .set({
          // 値を1つも変えない `UPDATE` は書けないので、ID を同じ値で書く。
          id,
          ...(name === undefined ? {} : { name }),
          ...(filter === undefined ? {} : { filter: JSON.stringify(filter) }),
        })
        .where(eq(savedFilters.id, id))
        .returning({ id: savedFilters.id })
        .all();
      return updated.length === 0 ? "not_found" : "updated";
    },
    remove: (id) =>
      db
        .delete(savedFilters)
        .where(eq(savedFilters.id, id))
        .returning({ id: savedFilters.id })
        .all().length > 0,
  };
}
