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

import type { Clock } from "@/server/application/ports/clock";
import type {
  ProductRepository,
  RepositoryRemoval,
  RepositoryRow,
} from "@/server/application/ports/product-repository";
import {
  isRepositoryCheckResult,
  type RepositoryCheck,
} from "@/server/domain/github-cache";
import {
  checkIssueLabelPrefix,
  type LabeledProduct,
} from "@/server/domain/issue-label";
import { type ProductExtension, restoreProduct } from "@/server/domain/product";
import {
  type ProductRunLimits,
  restoreProductRunLimits,
  RUN_LIMIT_FIELDS,
} from "@/server/domain/product-run-limits";
import { judgeRepositoryAddition } from "@/server/domain/repository-addition";
import {
  includesRepository,
  planRepositoryIdentity,
  type RepositoryOwner,
} from "@/server/domain/repository-identity";
import { judgeRepositoryRemoval } from "@/server/domain/repository-removal";
import { isRunResult, type RunResult } from "@/server/domain/run";
import type {
  ProductChangeKey,
  RepositoryChangeKey,
  SettingChangeEntry,
  SettingValue,
} from "@/server/domain/setting-change";
import type { FieldError, Result } from "@/server/domain/validation";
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
  workItems,
} from "@/server/infrastructure/db/schema";
import {
  adoptProblemsOfCheckedRepository,
  adoptProblemsOfRepository,
  detachProblemsOfRepository,
  moveProblemsToRepository,
  removeProblemsOfProducts,
} from "@/server/infrastructure/db/sqlite-scheduled-check-problems";
import {
  removeChecksOfRepositories,
  switchOffChecksOfProduct,
} from "@/server/infrastructure/db/sqlite-scheduled-check-store";
import {
  type NewSettingChange,
  recordSettingChange,
} from "@/server/infrastructure/db/sqlite-setting-change-repository";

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

// 不正な値の行を指す文。行の ID と、理由を並べる。
function invalidRowText(id: string, errors: readonly FieldError[]): string {
  const reasons = errors
    .map((error) => `${error.field} ${error.code}`)
    .join(", ");
  return `Invalid product row ${id}: ${reasons}`;
}

// 不正な値の行を黙って飛ばさず、行の ID を付けて止める。API は 500 を返す。
function unwrap<T>(result: Result<T>, id: string): T {
  if (result.ok) return result.value;
  throw new Error(invalidRowText(id, result.errors));
}

// 読み戻した接頭辞を、決まりに合うか確かめる。NULL は、決めていないものとして読む。
// 空文字は持たない(保存の前に NULL にする)ので、空文字の行は、ほかの不正な値と同じく例外にする。
// 接頭辞は、ラベルを見る読み出し(`listLabeledProducts`)だけが読む。壊れた行が、プロダクトの一般の読み出し(`findById`)を止めないため。
function checkStoredPrefix(row: {
  readonly issueLabelPrefix: string | null;
}): Result<string | null> {
  if (row.issueLabelPrefix === null) return { ok: true, value: null };
  return checkIssueLabelPrefix(row.issueLabelPrefix, "issueLabelPrefix");
}

function readIssueLabelPrefix(row: {
  readonly id: string;
  readonly issueLabelPrefix: string | null;
}): string | null {
  return unwrap(checkStoredPrefix(row), row.id);
}

// 拡張リポジトリの2つの列を、値に戻す。2つとも NULL なら結んでいない。
// 片方だけ値を持つ行は、壊れた行なので、「結んでいない」として読まずに例外で表に出す(CHECK 制約を付けない代わりの、読み戻しの確かめ)。
function readExtension(row: {
  readonly id: string;
  readonly extensionFullName: string | null;
  readonly extensionGithubId: string | null;
}): ProductExtension | null {
  const { extensionFullName: fullName, extensionGithubId: githubId } = row;
  if (fullName === null && githubId === null) return null;
  if (fullName === null || githubId === null) {
    throw new Error(`Invalid product row ${row.id}: extension invalid_value`);
  }
  return { fullName, githubId };
}

// 消したプロダクトも含めて、すべてのプロダクトの拡張リポジトリを読む。
// 消したプロダクトの拡張リポジトリも、掃除まで作業するリポジトリとして登録させないため。
function allExtensions(
  executor: Pick<AppDatabase, "select">,
  options: { readonly aliveOnly: boolean } = { aliveOnly: false },
): ProductExtension[] {
  return executor
    .select({
      id: products.id,
      extensionFullName: products.extensionFullName,
      extensionGithubId: products.extensionGithubId,
    })
    .from(products)
    .where(options.aliveOnly ? isNull(products.deletedAt) : undefined)
    .orderBy(asc(products.createdAt), asc(products.id))
    .all()
    .flatMap((row) => readExtension(row) ?? []);
}

// 消したプロダクトの行も含めて、すべてのリポジトリの行を読む。
// 消したプロダクトを戻すと、その行も戻るので、拡張リポジトリにさせないため。
function allWorkRepositories(
  executor: Pick<AppDatabase, "select">,
): RepositoryOwner[] {
  return executor
    .select({
      fullName: repositories.fullName,
      githubId: repositories.githubId,
    })
    .from(repositories)
    .orderBy(
      sql`lower(${repositories.fullName})`,
      asc(repositories.fullName),
      asc(repositories.id),
    )
    .all();
}

// 生きているプロダクトの、名前と今の拡張リポジトリを読む。生きているプロダクトがなければ undefined。
// 拡張リポジトリは、結んでいなければ null。名前は、設定の履歴の行の見出しに使う。
function currentExtension(
  executor: Pick<AppDatabase, "select">,
  productId: string,
): { name: string; extension: ProductExtension | null } | undefined {
  const row = executor
    .select({
      id: products.id,
      name: products.name,
      extensionFullName: products.extensionFullName,
      extensionGithubId: products.extensionGithubId,
    })
    .from(products)
    .where(and(eq(products.id, productId), ALIVE))
    .get();
  return row === undefined
    ? undefined
    : { name: row.name, extension: readExtension(row) };
}

// 生きているプロダクトを ID で選ぶ問い合わせ。副問い合わせにも、トランザクションの中の読み出しにも使う。
// 名前は、設定の履歴の行の見出しに使う。
function aliveProduct(executor: Pick<AppDatabase, "select">, id: string) {
  return executor
    .select({ id: products.id, name: products.name })
    .from(products)
    .where(and(eq(products.id, id), ALIVE));
}

// 設定の履歴の、リポジトリの行の値。どのプロダクトに属していたかを残す。
function membership(owner: { id: string; name: string }): SettingValue {
  return { productId: owner.id, productName: owner.name };
}

// 設定の履歴の、拡張リポジトリの値。結んでいなければ、値がないことにする。
function extensionValue(
  extension: ProductExtension | null,
): SettingValue | null {
  return extension === null
    ? null
    : { fullName: extension.fullName, githubId: extension.githubId };
}

// プロダクトの生きているタスクの、状態、選んだリポジトリ、最新の実行の結果、開いた入力待ちの止まりがあるかを読む。登録と外す操作が、トランザクションの中で使う。
// 最新の実行は、`sqlite-run-repository.ts` の `listByWorkItem` と同じく、開始の新しい順、回数の大きい順の先頭である。
// ただし、修正の実行は数えない。中止の分け方(`isCanceledMidRun`)は、PR を作る側の最新の実行と、開いた止まりで決めるため。
// 開いた止まりは、続きの実行も閉じた時刻もない止まりである。
function liveWorkItemsOf(
  executor: Pick<AppDatabase, "select">,
  productId: string,
): {
  id: string;
  status: WorkItemStatus;
  repository: string | null;
  latestRunResult: RunResult | undefined;
  hasOpenInputRequest: boolean;
  canceledForClosedPullRequest: boolean;
}[] {
  return executor
    .select({
      id: workItems.id,
      status: workItems.status,
      repository: workItems.repository,
      // drizzle は、1つの表から読むときに列を表の名前なしで書く。副問い合わせの中の `id` が runs の列を指さないよう、表の名前を付けて書く。
      latestRunResult: sql<
        string | null
      >`(SELECT "runs"."result" FROM "runs" WHERE "runs"."work_item_id" = "work_items"."id" AND "runs"."origin_run_id" IS NULL ORDER BY "runs"."started_at" DESC, "runs"."attempt" DESC LIMIT 1)`,
      // 最後に中止へ移った行の理由が、PR が閉じられたこと(`pr_closed`)か、新しいタスクが同じ PR をレビューしていること(`pr_taken`)か。続きから進める中止ではない。
      canceledForClosedPullRequest:
        sql<boolean>`(SELECT "work_item_status_changes"."reason" FROM "work_item_status_changes" WHERE "work_item_status_changes"."work_item_id" = "work_items"."id" AND "work_item_status_changes"."to_status" = 'canceled' ORDER BY "work_item_status_changes"."id" DESC LIMIT 1) IN ('pr_closed', 'pr_taken')`.mapWith(
          Boolean,
        ),
      hasOpenInputRequest:
        sql<boolean>`EXISTS (SELECT 1 FROM "input_requests" WHERE "input_requests"."work_item_id" = "work_items"."id" AND "input_requests"."continuation_run_id" IS NULL AND "input_requests"."closed_at" IS NULL)`.mapWith(
          Boolean,
        ),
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
        hasOpenInputRequest: item.hasOpenInputRequest,
        canceledForClosedPullRequest: item.canceledForClosedPullRequest,
      };
    });
}

// 生きているプロダクトを、リポジトリと一緒に、作った順に読む。接頭辞は、行のまま返し、読む側が確かめる。
// プロダクトごとに読まず、生きているプロダクトのリポジトリを1回で読んで分ける(`list` と同じ)。
function readLabeledRows(db: AppDatabase) {
  const rows = db
    .select({
      id: products.id,
      name: products.name,
      issueLabelPrefix: products.issueLabelPrefix,
    })
    .from(products)
    .where(ALIVE)
    .orderBy(asc(products.createdAt), asc(products.id))
    .all();
  const registered = db
    .select({
      productId: repositories.productId,
      fullName: repositories.fullName,
      githubId: repositories.githubId,
    })
    .from(repositories)
    .innerJoin(products, and(eq(products.id, repositories.productId), ALIVE))
    .orderBy(...REPOSITORY_ORDER)
    .all();
  const byProduct = Map.groupBy(registered, (row) => row.productId);
  return rows.map((row) => ({
    row,
    repositories: (byProduct.get(row.id) ?? []).map(
      ({ fullName, githubId }) => ({ fullName, githubId }),
    ),
  }));
}

/**
 * SQLite に保存する `ProductRepository` を作る。
 *
 * 範囲や振る舞いを変える書き込みは、書くのと同じトランザクションで、設定の履歴に足す。
 * 人の操作(`add`、`rename`、`markDeleted`、`restore`、`addRepository`、`removeRepository`、`setExtension`、`clearExtension`、`setIssueLabelPrefix`、`setRunLimits`)は、組み立てが渡した入口(`options.entry`)で足す。
 * ファクトリー自身の書き込み(`purgeDeletedBefore`、`renameExtension`)は、呼ぶ側が入口を渡す。
 * `recordRepositoryCheck` は、重なった行と一緒に消えた点検の流し方だけを、ファクトリーの書き込みとして足す。
 * 時刻は、書き込みが時刻の引数を持つもの(`add`、`rename`、`markDeleted`、`addRepository`)ではその時刻で、ほかは `options.clock` で決める。
 *
 * @param db `openDatabase` で開いた接続。
 * @param options 履歴に書く時刻の時計(`clock`)と、人の操作の入口(`entry`)。
 * @returns プロダクトとリポジトリの保存先。
 */
export function createSqliteProductRepository(
  db: AppDatabase,
  options: { readonly clock: Clock; readonly entry: SettingChangeEntry },
): ProductRepository {
  const { clock, entry } = options;

  // 履歴に1行足す。書き込みと同じトランザクションの `tx` で呼ぶ。`at` を省くと、時計の今の時刻で書く。
  function record(
    tx: Pick<AppDatabase, "insert">,
    by: SettingChangeEntry,
    change: Omit<NewSettingChange, "changedAt" | "entry">,
    at: Date = clock.now(),
  ): void {
    recordSettingChange(tx, { ...change, changedAt: at, entry: by });
  }

  // プロダクトの範囲の変更の行。
  function productChange(
    product: { id: string; name: string },
    key: ProductChangeKey,
    before: SettingValue | null,
    after: SettingValue | null,
  ): Omit<NewSettingChange, "changedAt" | "entry"> {
    return {
      scope: "product",
      targetId: product.id,
      targetLabel: product.name,
      key,
      before,
      after,
    };
  }

  // リポジトリの行の範囲の変更の行。`owner` は、行が属していたプロダクト。
  function repositoryChange(
    row: { id: string; fullName: string },
    key: RepositoryChangeKey,
    owner: { id: string; name: string },
    direction: "in" | "out",
  ): Omit<NewSettingChange, "changedAt" | "entry"> {
    return {
      scope: "repository",
      targetId: row.id,
      targetLabel: row.fullName,
      key,
      before: direction === "out" ? membership(owner) : null,
      after: direction === "in" ? membership(owner) : null,
    };
  }

  return {
    add(product) {
      return db.transaction(
        (tx): "added" | "name_taken" => {
          const added = catchConflict(
            () =>
              tx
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
          if (added === CONFLICT) return "name_taken";
          record(
            tx,
            entry,
            productChange(product, "added", null, product.name),
            product.createdAt,
          );
          return "added";
        },
        { behavior: "immediate" },
      );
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
          extensionFullName: products.extensionFullName,
          extensionGithubId: products.extensionGithubId,
          // 画面に見えている(消していない)タスクだけを数える。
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
      const { workItemCount, extensionFullName, extensionGithubId, ...stored } =
        row;
      const values = unwrap(restoreProduct(stored), id);
      const extension = readExtension({
        id,
        extensionFullName,
        extensionGithubId,
      });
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
      return {
        ...values,
        repositories: registered,
        extension,
        workItemCount,
      };
    },

    rename(id, name, updatedAt) {
      return db.transaction(
        (tx): "renamed" | "not_found" | "name_taken" => {
          const current = aliveProduct(tx, id).get();
          if (current === undefined) return "not_found";
          const renamed = catchConflict(
            () =>
              tx
                .update(products)
                .set({ name, updatedAt })
                .where(eq(products.id, id))
                .run(),
            NAME_CONFLICT,
          );
          if (renamed === CONFLICT) return "name_taken";
          // 同じ名前に変えたときは、値が変わっていないので、履歴に書かない。
          if (current.name !== name) {
            record(
              tx,
              entry,
              productChange({ id, name }, "name", current.name, name),
              updatedAt,
            );
          }
          return "renamed";
        },
        { behavior: "immediate" },
      );
    },

    markDeleted(id, deletedAt) {
      return db.transaction(
        (tx) => {
          const current = aliveProduct(tx, id).get();
          if (current === undefined) return false;
          tx.update(products)
            .set({ deletedAt })
            .where(eq(products.id, id))
            .run();
          record(
            tx,
            entry,
            productChange(current, "deleted", null, null),
            deletedAt,
          );
          switchOffChecksOfProduct(tx, id, { at: deletedAt, entry });
          return true;
        },
        { behavior: "immediate" },
      );
    },

    restore(id) {
      return db.transaction(
        (tx): "restored" | "not_found" | "name_taken" => {
          const current = tx
            .select({ name: products.name, deletedAt: products.deletedAt })
            .from(products)
            .where(eq(products.id, id))
            .get();
          if (current === undefined) return "not_found";
          const restored = catchConflict(
            () =>
              tx
                .update(products)
                .set({ deletedAt: null })
                .where(eq(products.id, id))
                .run(),
            NAME_CONFLICT,
          );
          if (restored === CONFLICT) return "name_taken";
          // 削除の印のないプロダクトは、何も変わらないので、履歴に書かない。
          if (current.deletedAt !== null) {
            record(
              tx,
              entry,
              productChange({ id, name: current.name }, "restored", null, null),
            );
          }
          return "restored";
        },
        { behavior: "immediate" },
      );
    },

    purgeDeletedBefore(thresholdMs, by) {
      // 外部キーが、タスクとリポジトリの残るプロダクトの削除を止める。
      // タスクを未定にし、点検の流し方と問題、リポジトリ、プロダクトの順に消す。
      // drizzle の bun:sqlite のトランザクションは、async の関数を渡すと待つ前にコミットされるので、同期で書く。
      // Date は、domain と application が Date の global を使わないので、ここで作る。
      // 印のない行は、NULL との比べが偽になるので消えない。
      return db.transaction(
        (tx) => {
          const expired = lte(products.deletedAt, new Date(thresholdMs));
          const expiredIds = () =>
            tx.select({ id: products.id }).from(products).where(expired);
          // 完全に消すことは、ファクトリー自身が、範囲を変えるので、行を消す前に名前を読んで履歴に残す。
          const doomed = tx
            .select({ id: products.id, name: products.name })
            .from(products)
            .where(expired)
            .all();
          // 論理削除したタスクも未定にする。残すと、外部キーがプロダクトの削除を止めるため。
          // 掃除はタスク自身の値の変更ではないので、updated_at は変えない。
          tx.update(workItems)
            .set({ productId: null })
            .where(inArray(workItems.productId, expiredIds()))
            .run();
          const doomedRepositories = tx
            .select({ id: repositories.id })
            .from(repositories)
            .where(inArray(repositories.productId, expiredIds()))
            .all()
            .map((row) => row.id);
          removeProblemsOfProducts(
            tx,
            doomed.map(({ id }) => id),
          );
          removeChecksOfRepositories(tx, doomedRepositories, {
            at: clock.now(),
            entry: by,
          });
          tx.delete(repositories)
            .where(inArray(repositories.productId, expiredIds()))
            .run();
          tx.delete(products).where(expired).run();
          for (const product of doomed) {
            record(tx, by, productChange(product, "purged", null, null));
          }
          return doomed.length;
        },
        { behavior: "immediate" },
      );
    },

    addRepository(repository) {
      // プロダクトが生きているかの確かめと書き込みの間に、削除が入らないよう、1つのトランザクションにする。
      // IMMEDIATE で始め、最初から書き込みの鍵を取る(sqlite-work-item-repository.ts の move と同じ理由)。
      return db.transaction(
        // 戻り値の型を書き、"added" が string に広がらないようにする。
        (
          tx,
        ):
          | "added"
          | "product_not_found"
          | "already_registered"
          | "registered_as_extension" => {
          const owner = aliveProduct(tx, repository.productId).get();
          if (owner === undefined) return "product_not_found";
          // 拡張リポジトリは、消したプロダクトのものも数える。確かめと書き込みは、同じトランザクションで行う。
          if (includesRepository(allExtensions(tx), repository)) {
            return "registered_as_extension";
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
          adoptProblemsOfRepository(tx, repository);
          record(
            tx,
            entry,
            repositoryChange(repository, "registered", owner, "in"),
            repository.createdAt,
          );
          // 選ばずに前のリポジトリを使っていたタスクに、その名前を残す。書くタスクは `judgeRepositoryAddition` が決める。
          // タスク自身の値の変更ではないので、updated_at は変えない(外すときと同じ)。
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
      // 使うタスクを数えてから消すまでの間に、着手や状態の変化が入らないよう、IMMEDIATE で始める。
      return db.transaction(
        (tx): RepositoryRemoval => {
          const owner = aliveProduct(tx, productId).get();
          if (owner === undefined) return { kind: "not_found" };
          const registered = tx
            .select({
              id: repositories.id,
              productId: repositories.productId,
              fullName: repositories.fullName,
              githubId: repositories.githubId,
            })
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
          detachProblemsOfRepository(tx, target);
          removeChecksOfRepositories(tx, [repositoryId], {
            at: clock.now(),
            entry,
          });
          tx.delete(repositories)
            .where(eq(repositories.id, repositoryId))
            .run();
          record(tx, entry, repositoryChange(target, "removed", owner, "out"));
          // 選ばずに使っていたタスクに、外したリポジトリの名前を残す。ほかのリポジトリへ黙って移らないため。
          // 元に戻せば、同じ名前のリポジトリが戻るので、そのまま使える。タスク自身の値の変更ではないので、updated_at は変えない。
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

    setExtension(productId, extension, options) {
      // 作業するリポジトリを読んでから書くまでの間に、登録が入らないよう、IMMEDIATE で始める。
      return db.transaction(
        (
          tx,
        ):
          | "set"
          | "product_not_found"
          | "registered_as_work_repository"
          | "occupied" => {
          const current = currentExtension(tx, productId);
          if (current === undefined) return "product_not_found";
          const previous = current.extension;
          if (
            options?.ifEmpty === true &&
            previous !== null &&
            previous.githubId !== extension.githubId
          ) {
            return "occupied";
          }
          // 作業するリポジトリは、消したプロダクトの行も数える。
          if (includesRepository(allWorkRepositories(tx), extension)) {
            return "registered_as_work_repository";
          }
          tx.update(products)
            .set({
              extensionFullName: extension.fullName,
              extensionGithubId: extension.githubId,
            })
            .where(eq(products.id, productId))
            .run();
          // 同じものを結び直したときは、値が変わっていないので、履歴に書かない。
          if (
            previous?.fullName !== extension.fullName ||
            previous.githubId !== extension.githubId
          ) {
            record(
              tx,
              entry,
              productChange(
                { id: productId, name: current.name },
                "extension",
                extensionValue(previous),
                extensionValue(extension),
              ),
            );
          }
          return "set";
        },
        { behavior: "immediate" },
      );
    },

    clearExtension(productId, expectedGithubId) {
      // 読んでから書くまでの間に、結び直しが入らないよう、IMMEDIATE で始める。
      return db.transaction(
        (tx): "cleared" | "product_not_found" | "changed" => {
          const current = currentExtension(tx, productId);
          if (current === undefined) return "product_not_found";
          if (current.extension?.githubId !== expectedGithubId) {
            return "changed";
          }
          tx.update(products)
            .set({ extensionFullName: null, extensionGithubId: null })
            .where(eq(products.id, productId))
            .run();
          record(
            tx,
            entry,
            productChange(
              { id: productId, name: current.name },
              "extension",
              extensionValue(current.extension),
              null,
            ),
          );
          return "cleared";
        },
        { behavior: "immediate" },
      );
    },

    renameExtension(githubId, fullName, by) {
      db.transaction(
        (tx) => {
          // 名前が変わるプロダクトだけを、履歴に書く。消したプロダクトの行も書き換わる。
          const renamed = tx
            .select({
              id: products.id,
              name: products.name,
              extensionFullName: products.extensionFullName,
              extensionGithubId: products.extensionGithubId,
            })
            .from(products)
            .where(
              and(
                eq(products.extensionGithubId, githubId),
                ne(products.extensionFullName, fullName),
              ),
            )
            .all();
          tx.update(products)
            .set({ extensionFullName: fullName })
            .where(eq(products.extensionGithubId, githubId))
            .run();
          for (const product of renamed) {
            record(
              tx,
              by,
              productChange(
                product,
                "extension",
                extensionValue(readExtension(product)),
                { fullName, githubId },
              ),
            );
          }
        },
        { behavior: "immediate" },
      );
    },

    listExtensionRepositories() {
      return allExtensions(db);
    },

    listLiveExtensions() {
      return allExtensions(db, { aliveOnly: true });
    },

    listWorkRepositories() {
      return allWorkRepositories(db);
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
          // 拡張リポジトリと同じリポジトリには、ID と名前を書き戻さない。
          // ID のない行に書くと、1つのリポジトリが、作業するリポジトリと拡張リポジトリを兼ねてしまうため。
          // 行は今のまま残り、確かめた結果の書き込みだけを続ける。
          if (
            identity !== null &&
            !includesRepository(allExtensions(tx), identity)
          ) {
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
              // 消す行は、同じリポジトリの重なりで、同じリポジトリは残る。範囲は変わらないので、履歴には書かない。
              // その行の点検の流し方は、残る行に移さない。認め直しを求めるほうが、別の行の設定を上書きするより安全なため。
              // 見つけた問題は、残る行に移す。終わっていないタスクと見送った問題を、忘れないため。
              for (const { id, keptId } of plan.removals) {
                moveProblemsToRepository(tx, id, keptId);
              }
              const removed = plan.removals.map(({ id }) => id);
              removeChecksOfRepositories(tx, removed, {
                at: check.checkedAt,
                entry: "factory",
              });
              tx.delete(repositories)
                .where(inArray(repositories.id, removed))
                .run();
            }
            for (const update of plan.updates) {
              tx.update(repositories)
                .set({ fullName: update.fullName, githubId: update.githubId })
                .where(eq(repositories.id, update.id))
                .run();
            }
            // タスクの名前の書き換えは、タスク自身の値の変更ではないので、updated_at は変えない。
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
            // 先に外した行の問題は、上の `removals` に出ないので、ここで結び直す。
            // 書き換えなかった行も含める。結び直さない版が、先に ID と名前を書いた行もあるため。
            const sameRows = tx
              .select({
                id: repositories.id,
                productId: repositories.productId,
              })
              .from(repositories)
              .where(eq(repositories.githubId, identity.githubId))
              .all();
            for (const row of sameRows) {
              adoptProblemsOfCheckedRepository(tx, {
                ...row,
                githubId: identity.githubId,
              });
            }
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

    setIssueLabelPrefix(productId, prefix) {
      return db.transaction(
        (tx): "set" | "not_found" => {
          const current = tx
            .select({
              id: products.id,
              name: products.name,
              issueLabelPrefix: products.issueLabelPrefix,
            })
            .from(products)
            .where(and(eq(products.id, productId), ALIVE))
            .get();
          if (current === undefined) return "not_found";
          tx.update(products)
            .set({ issueLabelPrefix: prefix })
            .where(eq(products.id, productId))
            .run();
          // 値が変わらなかったときは、履歴に書かない。値がないこと(null)は、ファクトリー全体の接頭辞に合わせることである。
          if (current.issueLabelPrefix !== prefix) {
            record(
              tx,
              entry,
              productChange(
                current,
                "issueLabelPrefix",
                current.issueLabelPrefix,
                prefix,
              ),
            );
          }
          return "set";
        },
        { behavior: "immediate" },
      );
    },

    findRunLimits(productId) {
      const row = db
        .select({
          id: products.id,
          timeLimitMinutes: products.timeLimitMinutes,
          budgetUsd: products.budgetUsd,
        })
        .from(products)
        .where(eq(products.id, productId))
        .get();
      if (row === undefined) return undefined;
      return unwrap(restoreProductRunLimits(row), row.id);
    },

    setRunLimits(productId, changes) {
      return db.transaction(
        (tx): "set" | "not_found" => {
          const current = tx
            .select({
              id: products.id,
              name: products.name,
              timeLimitMinutes: products.timeLimitMinutes,
              budgetUsd: products.budgetUsd,
            })
            .from(products)
            .where(and(eq(products.id, productId), ALIVE))
            .get();
          if (current === undefined) return "not_found";
          const next: ProductRunLimits = { ...current, ...changes };
          tx.update(products)
            .set({
              timeLimitMinutes: next.timeLimitMinutes,
              budgetUsd: next.budgetUsd,
            })
            .where(eq(products.id, productId))
            .run();
          // 値が変わった項目だけを、履歴に書く。値がないこと(null)は、全体の設定に従うことである。
          for (const field of RUN_LIMIT_FIELDS) {
            if (current[field] === next[field]) continue;
            record(
              tx,
              entry,
              productChange(current, field, current[field], next[field]),
            );
          }
          return "set";
        },
        { behavior: "immediate" },
      );
    },

    listLabeledProducts() {
      return readLabeledRows(db).map(({ row, repositories }) => ({
        id: row.id,
        name: row.name,
        issueLabelPrefix: readIssueLabelPrefix(row),
        repositories,
      }));
    },

    listIntakeProducts() {
      const products: LabeledProduct[] = [];
      const unreadable: { id: string; name: string; reason: string }[] = [];
      for (const { row, repositories } of readLabeledRows(db)) {
        const prefix = checkStoredPrefix(row);
        if (prefix.ok) {
          products.push({
            id: row.id,
            name: row.name,
            issueLabelPrefix: prefix.value,
            repositories,
          });
        } else {
          unreadable.push({
            id: row.id,
            name: row.name,
            reason: invalidRowText(row.id, prefix.errors),
          });
        }
      }
      return { products, unreadable };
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
