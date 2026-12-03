import {
  and,
  asc,
  count,
  eq,
  exists,
  inArray,
  isNull,
  lte,
  sql,
} from "drizzle-orm";

import type { ProductRepository } from "@/server/application/ports/product-repository";
import { restoreProduct } from "@/server/domain/product";
import type { Result } from "@/server/domain/validation";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  products,
  repositories,
  workItems,
} from "@/server/infrastructure/db/schema";

// 生きている(削除の印のない)プロダクト。
const ALIVE = isNull(products.deletedAt);

// 一意の制約に当たったときの、SQLite のエラーの文。
// 生きているプロダクトの名前のぶつかりと、同じプロダクトへの二重の登録を見分ける。
const NAME_CONFLICT = "UNIQUE constraint failed: products.name";
const REPOSITORY_CONFLICT =
  "UNIQUE constraint failed: repositories.product_id, repositories.full_name";

// 書き込みが一意の制約に当たったことを表す値。
const CONFLICT = Symbol("conflict");

// 書き込みが、`message` の一意の制約に当たったら CONFLICT を返す。ほかの例外は、そのまま投げる。
// 先に読んで確かめず、制約に任せる。確かめてから書くまでの間に、ほかの書き込みが入っても防げるため。
// SQLite のエラーの文で見分けられるのは、クエリビルダーの呼び出しだけである。
// `db.run(sql…)` は、エラーを DrizzleError に包んで文を変えるので、書き込みをそちらへ移さない。
function catchConflict<T>(
  write: () => T,
  message: string,
): T | typeof CONFLICT {
  try {
    return write();
  } catch (error) {
    if (error instanceof Error && error.message === message) return CONFLICT;
    throw error;
  }
}

// 不正な値の行を黙って飛ばさず、行の ID を付けて止める。API は 500 を返す。
function unwrap<T>(result: Result<T>, id: string): T {
  if (result.ok) return result.value;
  const reasons = result.errors
    .map((error) => `${error.field} ${error.code}`)
    .join(", ");
  throw new Error(`Invalid product row ${id}: ${reasons}`);
}

// 生きているプロダクトを ID で選ぶ問い合わせ。副問い合わせにも、トランザクションの中の読み出しにも使う。
function aliveProduct(executor: Pick<AppDatabase, "select">, id: string) {
  return executor
    .select({ id: products.id })
    .from(products)
    .where(and(eq(products.id, id), ALIVE));
}

/**
 * SQLite に保存する `ProductRepository` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns プロダクトとリポジトリの保存先。
 */
export function createSqliteProductRepository(
  db: AppDatabase,
): ProductRepository {
  return {
    add(product) {
      const added = catchConflict(
        () =>
          db
            .insert(products)
            .values({
              id: product.id,
              name: product.name,
              createdAt: product.createdAt,
              updatedAt: product.updatedAt,
            })
            .run(),
        NAME_CONFLICT,
      );
      return added === CONFLICT ? "name_taken" : "added";
    },

    list() {
      return db
        .select({ id: products.id, name: products.name })
        .from(products)
        .where(ALIVE)
        .orderBy(asc(products.createdAt), asc(products.id))
        .all();
    },

    findById(id) {
      // `deleted_at` をプロダクトの値に混ぜないよう、名指しで読む。
      const row = db
        .select({
          id: products.id,
          name: products.name,
          createdAt: products.createdAt,
          updatedAt: products.updatedAt,
        })
        .from(products)
        .where(and(eq(products.id, id), ALIVE))
        .get();
      if (row === undefined) return undefined;
      const values = unwrap(restoreProduct(row), id);
      // 大文字と小文字を区別しない順に並べ、同じなら区別した順にする。
      // GitHub の正式な表記には大文字が混ざり、区別すると大文字の owner が先に固まるため。
      const registered = db
        .select({ id: repositories.id, fullName: repositories.fullName })
        .from(repositories)
        .where(eq(repositories.productId, id))
        .orderBy(
          sql`${repositories.fullName} COLLATE NOCASE`,
          // 大文字と小文字だけが違う行の並びを、SQLite の実行計画が選ぶインデックスに任せないため。
          asc(repositories.fullName),
        )
        .all();
      // 画面に見えている作業項目だけを数える。消した作業項目は、確かめる相手にしない。
      // 集計は必ず1行を返す。その1行の値を取り出す。
      const workItemCount = db
        .select({ count: count() })
        .from(workItems)
        .where(and(eq(workItems.productId, id), isNull(workItems.deletedAt)))
        .all()
        .reduce((_total, row) => row.count, 0);
      return { ...values, repositories: registered, workItemCount };
    },

    rename(id, name, updatedAt) {
      const renamed = catchConflict(
        () =>
          db
            .update(products)
            .set({ name, updatedAt })
            .where(and(eq(products.id, id), ALIVE))
            .returning({ id: products.id })
            .all().length > 0,
        NAME_CONFLICT,
      );
      if (renamed === CONFLICT) return "name_taken";
      return renamed ? "renamed" : "not_found";
    },

    markDeleted(id, deletedAt) {
      const marked = db
        .update(products)
        .set({ deletedAt })
        .where(and(eq(products.id, id), ALIVE))
        .returning({ id: products.id })
        .all();
      return marked.length > 0;
    },

    restore(id) {
      const restored = catchConflict(
        () =>
          db
            .update(products)
            .set({ deletedAt: null })
            .where(eq(products.id, id))
            .returning({ id: products.id })
            .all().length > 0,
        NAME_CONFLICT,
      );
      if (restored === CONFLICT) return "name_taken";
      return restored ? "restored" : "not_found";
    },

    purgeDeletedBefore(thresholdMs) {
      // 外部キーが、作業項目かリポジトリの残るプロダクトの削除を止める。
      // 作業項目を未定にし、リポジトリ、プロダクトの順に消す。
      // drizzle の bun:sqlite のトランザクションは、async の関数を渡すと待つ前にコミットされるので、同期で書く。
      // Date は、domain と application が Date の global を使わないので、ここで作る。
      // 印のない行は、NULL との比べが偽になるので消えない。
      return db.transaction(
        (tx) => {
          const expired = lte(products.deletedAt, new Date(thresholdMs));
          const expiredIds = () =>
            tx.select({ id: products.id }).from(products).where(expired);
          // 論理削除した作業項目も未定にする。残すと、外部キーがプロダクトの削除を止めるため。
          // 掃除は項目自身の値の変更ではないので、updated_at は変えない。
          tx.update(workItems)
            .set({ productId: null })
            .where(inArray(workItems.productId, expiredIds()))
            .run();
          tx.delete(repositories)
            .where(inArray(repositories.productId, expiredIds()))
            .run();
          return tx
            .delete(products)
            .where(expired)
            .returning({ id: products.id })
            .all().length;
        },
        { behavior: "immediate" },
      );
    },

    addRepository(repository) {
      // プロダクトが生きているかの確かめと書き込みの間に、削除が入らないよう、1つのトランザクションにする。
      // IMMEDIATE で始め、最初から書き込みの鍵を取る(sqlite-work-item-repository.ts の move と同じ理由)。
      return db.transaction(
        // 戻り値の型を書き、"added" が string に広がらないようにする。
        (tx): "added" | "product_not_found" | "already_registered" => {
          if (aliveProduct(tx, repository.productId).get() === undefined) {
            return "product_not_found";
          }
          const added = catchConflict(
            () =>
              tx
                .insert(repositories)
                .values({
                  id: repository.id,
                  productId: repository.productId,
                  fullName: repository.fullName,
                  createdAt: repository.createdAt,
                })
                .run(),
            REPOSITORY_CONFLICT,
          );
          return added === CONFLICT ? "already_registered" : "added";
        },
        { behavior: "immediate" },
      );
    },

    removeRepository(productId, repositoryId) {
      const removed = db
        .delete(repositories)
        .where(
          and(
            eq(repositories.id, repositoryId),
            eq(repositories.productId, productId),
            exists(aliveProduct(db, productId)),
          ),
        )
        .returning({ id: repositories.id })
        .all();
      return removed.length > 0;
    },
  };
}
