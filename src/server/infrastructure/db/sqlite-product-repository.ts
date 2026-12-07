import {
  and,
  asc,
  eq,
  exists,
  inArray,
  isNull,
  lte,
  ne,
  or,
  sql,
} from "drizzle-orm";

import type {
  ProductRepository,
  RepositoryRemoval,
  RepositoryRow,
} from "@/server/application/ports/product-repository";
import {
  isRepositoryCheckResult,
  type RepositoryCheck,
} from "@/server/domain/github-cache";
import { restoreProduct } from "@/server/domain/product";
import { judgeRepositoryAddition } from "@/server/domain/repository-addition";
import { planRepositoryIdentity } from "@/server/domain/repository-identity";
import { judgeRepositoryRemoval } from "@/server/domain/repository-removal";
import { isRunResult, type RunResult } from "@/server/domain/run";
import type { Result } from "@/server/domain/validation";
import {
  isWorkItemStatus,
  type WorkItemStatus,
} from "@/server/domain/work-item";
import {
  catchConflict,
  CONFLICT,
} from "@/server/infrastructure/db/catch-conflict";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  products,
  repositories,
  repositoryCiAcceptances,
  repositoryPreparations,
  workItems,
} from "@/server/infrastructure/db/schema";

// 生きている(削除の印のない)プロダクト。
const ALIVE = isNull(products.deletedAt);

// リポジトリの並び。詳細と一覧で同じ順にする。
// 大文字と小文字を区別しない順に並べ、同じなら区別した順にする。
// GitHub の正式な表記には大文字が混ざり、区別すると大文字の owner が先に固まるため。
// 後ろの順は、大文字と小文字だけが違う行の並びを、SQLite の実行計画が選ぶインデックスに任せないため。
const REPOSITORY_ORDER = [
  sql`${repositories.fullName} COLLATE NOCASE`,
  asc(repositories.fullName),
];

// 一意の制約に当たったときの、SQLite のエラーの文。
// 生きているプロダクトの名前のぶつかりと、同じプロダクトへの二重の登録を見分ける。
const NAME_CONFLICT = "UNIQUE constraint failed: products.name";
const REPOSITORY_CONFLICTS = [
  "UNIQUE constraint failed: repositories.product_id, repositories.full_name",
  "UNIQUE constraint failed: repositories.product_id, repositories.github_id",
];

// 確かめた結果の生の値を読み戻す。結果か時刻のどちらかがなければ、まだ確かめていないものとする。
function lastCheckOf(row: {
  readonly id: string;
  readonly checkResult: string | null;
  readonly checkedAt: Date | null;
}): RepositoryCheck | null {
  if (row.checkResult === null || row.checkedAt === null) return null;
  if (!isRepositoryCheckResult(row.checkResult)) {
    throw new Error(
      `Invalid repository row ${row.id}: check_result invalid_value`,
    );
  }
  return { result: row.checkResult, checkedAt: row.checkedAt };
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

// プロダクトの生きている作業項目の、状態、選んだリポジトリ、最新の実行の結果を読む。登録と外す操作が、トランザクションの中で使う。
// 最新の実行は、`sqlite-run-repository.ts` の `listByWorkItem` と同じく、開始の新しい順、回数の大きい順の先頭である。
function liveWorkItemsOf(
  executor: Pick<AppDatabase, "select">,
  productId: string,
): {
  id: string;
  status: WorkItemStatus;
  repository: string | null;
  latestRunResult: RunResult | undefined;
}[] {
  return executor
    .select({
      id: workItems.id,
      status: workItems.status,
      repository: workItems.repository,
      // drizzle は、1つの表から読むときに列を表の名前なしで書く。副問い合わせの中の `id` が runs の列を指さないよう、表の名前を付けて書く。
      latestRunResult: sql<
        string | null
      >`(SELECT "runs"."result" FROM "runs" WHERE "runs"."work_item_id" = "work_items"."id" ORDER BY "runs"."started_at" DESC, "runs"."attempt" DESC LIMIT 1)`,
    })
    .from(workItems)
    .where(and(eq(workItems.productId, productId), isNull(workItems.deletedAt)))
    .all()
    .map((item) => {
      const { status } = item;
      if (!isWorkItemStatus(status)) {
        throw new Error(
          `Invalid work item row ${item.id}: status invalid_value`,
        );
      }
      const { latestRunResult } = item;
      if (latestRunResult !== null && !isRunResult(latestRunResult)) {
        throw new Error(
          `Invalid work item row ${item.id}: latest run result invalid_value`,
        );
      }
      return {
        id: item.id,
        status,
        repository: item.repository,
        latestRunResult: latestRunResult ?? undefined,
      };
    });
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
      const rows = db
        .select({ id: products.id, name: products.name })
        .from(products)
        .where(ALIVE)
        .orderBy(asc(products.createdAt), asc(products.id))
        .all();
      // プロダクトごとに読まず、生きているプロダクトのリポジトリを1回で読んで分ける。
      const registered = db
        .select({
          productId: repositories.productId,
          fullName: repositories.fullName,
        })
        .from(repositories)
        .innerJoin(
          products,
          and(eq(products.id, repositories.productId), ALIVE),
        )
        .orderBy(...REPOSITORY_ORDER)
        .all();
      // 分けた後も、各プロダクトの中では読んだ順(リポジトリの並び)が保たれる。
      const byProduct = Map.groupBy(registered, (row) => row.productId);
      return rows.map((row) => ({
        ...row,
        repositories:
          byProduct.get(row.id)?.map((repository) => repository.fullName) ?? [],
      }));
    },

    findById(id) {
      // `deleted_at` をプロダクトの値に混ぜないよう、名指しで読む。
      const row = db
        .select({
          id: products.id,
          name: products.name,
          createdAt: products.createdAt,
          updatedAt: products.updatedAt,
          // 画面に見えている(消していない)作業項目だけを数える。
          workItemCount: db.$count(
            workItems,
            and(
              eq(workItems.productId, products.id),
              isNull(workItems.deletedAt),
            ),
          ),
        })
        .from(products)
        .where(and(eq(products.id, id), ALIVE))
        .get();
      if (row === undefined) return undefined;
      const { workItemCount, ...stored } = row;
      const values = unwrap(restoreProduct(stored), id);
      const registered = db
        .select({
          id: repositories.id,
          fullName: repositories.fullName,
          githubId: repositories.githubId,
        })
        .from(repositories)
        .where(eq(repositories.productId, id))
        .orderBy(...REPOSITORY_ORDER)
        .all();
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
      // 外部キーが、作業項目、リポジトリ、CI の受け入れの残るプロダクトの削除を止める。
      // 作業項目を未定にし、リポジトリ、CI の受け入れ、プロダクトの順に消す。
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
          // CI の受け入れは足すだけの記録だが、プロダクトを外部キーで指すので、プロダクトと一緒に消す。
          tx.delete(repositoryCiAcceptances)
            .where(inArray(repositoryCiAcceptances.productId, expiredIds()))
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
          const before = tx
            .select({ fullName: repositories.fullName })
            .from(repositories)
            .where(eq(repositories.productId, repository.productId))
            .all()
            .map((row) => row.fullName);
          const added = catchConflict(
            () =>
              tx
                .insert(repositories)
                .values({
                  id: repository.id,
                  productId: repository.productId,
                  fullName: repository.fullName,
                  githubId: repository.githubId,
                  createdAt: repository.createdAt,
                })
                .run(),
            REPOSITORY_CONFLICTS,
          );
          if (added === CONFLICT) return "already_registered";
          // 選ばずに前のリポジトリを使っていた項目に、その名前を残す。書く項目は `judgeRepositoryAddition` が決める。
          // 項目自身の値の変更ではないので、updated_at は変えない(外すときと同じ)。
          const pin = judgeRepositoryAddition({
            productRepositories: before,
            workItems: liveWorkItemsOf(tx, repository.productId),
          });
          if (pin !== undefined && pin.pin.length > 0) {
            tx.update(workItems)
              .set({ repository: pin.fullName })
              .where(inArray(workItems.id, [...pin.pin]))
              .run();
          }
          return "added";
        },
        { behavior: "immediate" },
      );
    },

    removeRepository(productId, repositoryId, confirmed) {
      // 使う作業項目を数えてから消すまでの間に、着手や状態の変化が入らないよう、IMMEDIATE で始める。
      return db.transaction(
        (tx): RepositoryRemoval => {
          if (aliveProduct(tx, productId).get() === undefined) {
            return { kind: "not_found" };
          }
          const registered = tx
            .select({ id: repositories.id, fullName: repositories.fullName })
            .from(repositories)
            .where(eq(repositories.productId, productId))
            .all();
          const target = registered.find((row) => row.id === repositoryId);
          if (target === undefined) return { kind: "not_found" };
          const items = liveWorkItemsOf(tx, productId);
          const decision = judgeRepositoryRemoval({
            fullName: target.fullName,
            productRepositories: registered.map((row) => row.fullName),
            workItems: items,
            confirmed,
          });
          if (decision.kind === "in_use") return { kind: "in_use" };
          if (decision.kind === "confirm") {
            return {
              kind: "confirm_required",
              workItemCount: decision.workItemCount,
            };
          }
          tx.delete(repositories)
            .where(eq(repositories.id, repositoryId))
            .run();
          // 選ばずに使っていた項目に、外したリポジトリの名前を残す。ほかのリポジトリへ黙って移らないため。
          // 元に戻せば、同じ名前のリポジトリが戻るので、そのまま使える。項目自身の値の変更ではないので、updated_at は変えない。
          if (decision.pin.length > 0) {
            tx.update(workItems)
              .set({ repository: target.fullName })
              .where(inArray(workItems.id, [...decision.pin]))
              .run();
          }
          return { kind: "removed" };
        },
        { behavior: "immediate" },
      );
    },

    findRepository(productId, fullName): RepositoryRow | undefined {
      const row = db
        .select({
          id: repositories.id,
          productId: repositories.productId,
          fullName: repositories.fullName,
          githubId: repositories.githubId,
          checkResult: repositories.checkResult,
          checkedAt: repositories.checkedAt,
        })
        .from(repositories)
        .where(
          and(
            eq(repositories.productId, productId),
            eq(repositories.fullName, fullName),
            exists(aliveProduct(db, productId)),
          ),
        )
        .get();
      if (row === undefined) return undefined;
      return {
        id: row.id,
        productId: row.productId,
        fullName: row.fullName,
        githubId: row.githubId,
        lastCheck: lastCheckOf(row),
      };
    },

    listRepositoryRegistrations() {
      const rows = db
        .select({ id: repositories.id, createdAt: repositories.createdAt })
        .from(repositories)
        .innerJoin(
          products,
          and(
            eq(products.id, repositories.productId),
            isNull(products.deletedAt),
          ),
        )
        .all();
      return new Map(rows.map((row) => [row.id, row.createdAt]));
    },

    listRepositoryChecks(productId) {
      const rows = db
        .select({
          id: repositories.id,
          checkResult: repositories.checkResult,
          checkedAt: repositories.checkedAt,
        })
        .from(repositories)
        .where(
          and(
            eq(repositories.productId, productId),
            exists(aliveProduct(db, productId)),
          ),
        )
        .all();
      const checks = new Map<string, RepositoryCheck>();
      for (const row of rows) {
        const check = lastCheckOf(row);
        if (check !== null) checks.set(row.id, check);
      }
      return checks;
    },

    recordRepositoryCheck(repositoryId, { check, identity }) {
      // 読んでから書くまでの間に、登録や外す操作が入らないよう、IMMEDIATE で始める。
      db.transaction(
        (tx) => {
          const checked = tx
            .select({
              githubId: repositories.githubId,
              fullName: repositories.fullName,
            })
            .from(repositories)
            .where(eq(repositories.id, repositoryId))
            .get();
          if (identity !== null) {
            const linkedProducts = tx
              .select({ productId: repositories.productId })
              .from(repositories)
              .where(
                or(
                  eq(repositories.githubId, identity.githubId),
                  eq(repositories.id, repositoryId),
                ),
              );
            const rows = tx
              .select({
                id: repositories.id,
                productId: repositories.productId,
                fullName: repositories.fullName,
                githubId: repositories.githubId,
              })
              .from(repositories)
              .where(inArray(repositories.productId, linkedProducts))
              .all();
            const plan = planRepositoryIdentity(repositoryId, identity, rows);
            // 消す行を先に消す。残す行を新しい名前に変えるとき、一意の制約に当たらないため。
            if (plan.removals.length > 0) {
              tx.delete(repositories)
                .where(inArray(repositories.id, [...plan.removals]))
                .run();
            }
            for (const update of plan.updates) {
              tx.update(repositories)
                .set({ fullName: update.fullName, githubId: update.githubId })
                .where(eq(repositories.id, update.id))
                .run();
            }
            // 作業項目の名前の書き換えは、項目自身の値の変更ではないので、updated_at は変えない。
            for (const rename of plan.renames) {
              tx.update(workItems)
                .set({ repository: rename.to })
                .where(
                  and(
                    eq(workItems.productId, rename.productId),
                    eq(workItems.repository, rename.from),
                  ),
                )
                .run();
            }
            // リポジトリの準備の試みも、今の名前と ID にする。リポジトリの準備はリポジトリの行を外部キーで指さないので、名前と ID で見分ける。
            // ID のない試みは、確かめた行の古い名前でだけ見分ける。それより前の名前のまま残った試み(外して別の名前で登録し直した間に改名されたもの)は、書き戻さずに残る。
            const oldName = checked?.fullName;
            tx.update(repositoryPreparations)
              .set({ fullName: identity.fullName, githubId: identity.githubId })
              .where(
                or(
                  eq(repositoryPreparations.githubId, identity.githubId),
                  oldName === undefined
                    ? undefined
                    : and(
                        isNull(repositoryPreparations.githubId),
                        sql`lower(${repositoryPreparations.fullName}) = lower(${oldName})`,
                      ),
                ),
              )
              .run();
          }
          // 結果は、同じリポジトリのすべての行に書く。どのプロダクトから着手しても、同じ結果を使い回すため。
          const githubId = identity?.githubId ?? checked?.githubId ?? null;
          const sameRepository =
            githubId === null
              ? eq(repositories.id, repositoryId)
              : or(
                  eq(repositories.id, repositoryId),
                  eq(repositories.githubId, githubId),
                );
          if (identity === null) {
            // 使えない結果は、ID を持たない古い行にも、名前が同じなら書く(`isSameRepository` と同じ見分け方)。
            // 別のプロダクトの行が、前の結果のまま残らないようにするため。
            tx.update(repositories)
              .set({ checkResult: check.result, checkedAt: check.checkedAt })
              .where(
                checked === undefined
                  ? sameRepository
                  : or(
                      sameRepository,
                      and(
                        isNull(repositories.githubId),
                        sql`lower(${repositories.fullName}) = lower(${checked.fullName})`,
                      ),
                    ),
              )
              .run();
            return;
          }
          // 使ってよいという結果は、今の名前になった行にだけ書く。
          // 新しい名前を別のリポジトリの行が持つプロダクトでは、古い名前が残る(`planRepositoryIdentity`)。
          // その行に結果を覚えると、使い回す間は問い合わせずに古い名前で着手し、問い合わせる回とで振る舞いが変わる。
          // 前の結果も消し、毎回問い合わせて、同じように着手しないようにする。
          tx.update(repositories)
            .set({ checkResult: check.result, checkedAt: check.checkedAt })
            .where(
              and(sameRepository, eq(repositories.fullName, identity.fullName)),
            )
            .run();
          tx.update(repositories)
            .set({ checkResult: null, checkedAt: null })
            .where(
              and(sameRepository, ne(repositories.fullName, identity.fullName)),
            )
            .run();
        },
        { behavior: "immediate" },
      );
    },

    listRegisteredRepositories() {
      return db
        .select({
          id: repositories.id,
          productId: repositories.productId,
          fullName: repositories.fullName,
          githubId: repositories.githubId,
        })
        .from(repositories)
        .innerJoin(
          products,
          and(
            eq(products.id, repositories.productId),
            isNull(products.deletedAt),
          ),
        )
        .orderBy(
          sql`lower(${repositories.fullName})`,
          asc(repositories.fullName),
          asc(repositories.id),
        )
        .all();
    },
  };
}
