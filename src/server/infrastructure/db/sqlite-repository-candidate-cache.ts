import { eq } from "drizzle-orm";
import { z } from "zod";

import type { RepositoryCandidateCache } from "@/server/application/ports/repository-candidate-cache";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { repositoryCandidateCache } from "@/server/infrastructure/db/schema";

// 一覧を持つ1行の ID。
const ROW_ID = 1;

const itemsSchema = z.array(
  z.object({
    githubId: z.string(),
    fullName: z.string(),
    isPrivate: z.boolean(),
  }),
);

const INVALID_ITEMS = "Invalid repository candidate cache: items invalid_value";

// 書いた JSON を読み戻す。形が違えば、黙って捨てずに止める。API は 500 を返す。
function parseItems(text: string) {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(INVALID_ITEMS);
  }
  const parsed = itemsSchema.safeParse(json);
  if (!parsed.success) throw new Error(INVALID_ITEMS);
  return parsed.data;
}

/**
 * SQLite に覚える `RepositoryCandidateCache` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 候補の一覧の置き場。
 */
export function createSqliteRepositoryCandidateCache(
  db: AppDatabase,
): RepositoryCandidateCache {
  return {
    read() {
      const row = db
        .select({
          fetchedAt: repositoryCandidateCache.fetchedAt,
          items: repositoryCandidateCache.items,
        })
        .from(repositoryCandidateCache)
        .where(eq(repositoryCandidateCache.id, ROW_ID))
        .get();
      if (row === undefined) return undefined;
      return { fetchedAt: row.fetchedAt, candidates: parseItems(row.items) };
    },

    write(list) {
      const values = {
        fetchedAt: list.fetchedAt,
        items: JSON.stringify(list.candidates),
      };
      db.insert(repositoryCandidateCache)
        .values({ id: ROW_ID, ...values })
        .onConflictDoUpdate({
          target: repositoryCandidateCache.id,
          set: values,
        })
        .run();
    },
  };
}
