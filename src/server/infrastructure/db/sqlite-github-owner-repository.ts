import { asc, eq } from "drizzle-orm";

import type { GithubOwnerRepository } from "@/server/application/ports/github-owner-repository";
import {
  catchConflict,
  CONFLICT,
} from "@/server/infrastructure/db/catch-conflict";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { githubOwners } from "@/server/infrastructure/db/schema";

// 名前の一意の制約に当たったときの、SQLite のエラーの文。
// 式(lower(name))のインデックスでは、列の名前ではなく、インデックスの名前が出る。
const NAME_CONFLICT =
  "UNIQUE constraint failed: index 'github_owners_name_unique'";

/**
 * SQLite に保存する `GithubOwnerRepository` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns GitHub の owner の保存先。
 */
export function createSqliteGithubOwnerRepository(
  db: AppDatabase,
): GithubOwnerRepository {
  return {
    list() {
      return db
        .select({
          id: githubOwners.id,
          name: githubOwners.name,
          createdAt: githubOwners.createdAt,
        })
        .from(githubOwners)
        .orderBy(asc(githubOwners.createdAt), asc(githubOwners.id))
        .all();
    },

    add(owner, limit) {
      // 数えてから書くまでの間に、ほかの書き込みが入らないよう、1つのトランザクションにする。
      // IMMEDIATE で始め、最初から書き込みの鍵を取る(sqlite-product-repository.ts の addRepository と同じ理由)。
      return db.transaction(
        // 戻り値の型を書き、"added" が string に広がらないようにする。
        (tx): "added" | "already_registered" | "limit_reached" => {
          // 上限は 10 件と小さいので、行を読んで数える。
          const count = tx
            .select({ id: githubOwners.id })
            .from(githubOwners)
            .all().length;
          if (count >= limit) return "limit_reached";
          const added = catchConflict(
            () =>
              tx
                .insert(githubOwners)
                .values({
                  id: owner.id,
                  name: owner.name,
                  createdAt: owner.createdAt,
                })
                .run(),
            NAME_CONFLICT,
          );
          return added === CONFLICT ? "already_registered" : "added";
        },
        { behavior: "immediate" },
      );
    },

    remove(id) {
      return (
        db
          .delete(githubOwners)
          .where(eq(githubOwners.id, id))
          .returning({ id: githubOwners.id })
          .all().length > 0
      );
    },
  };
}
