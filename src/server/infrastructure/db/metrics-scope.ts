import { and, eq, isNull, type SQL, sql } from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";

import type { MetricsScope } from "@/server/domain/metrics-scope";
import { ALIVE_PRODUCT } from "@/server/infrastructure/db/alive-product";
import {
  products,
  runs,
  workItems,
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";

// 生きているプロダクトを結んだタスクの、プロダクトの条件。消したプロダクトは結ばれないので、「未定」に入る。
function productMatches(productId: MetricsScope["productId"]): SQL | undefined {
  if (productId === undefined) return undefined;
  return productId === null ? isNull(products.id) : eq(products.id, productId);
}

/**
 * 実行が、絞り込みに入るかの条件。プロダクトはタスクの今の所属で、リポジトリは実行が使ったもので決める。
 *
 * 列に付けた単項の `+` は、この条件に索引を使わせない。足しても、もとの問い合わせの読む順を変えないためである。
 *
 * @param runId 実行の ID の列。NULL の行は、絞り込みがあれば当たらない。
 * @param scope 絞り込み。
 * @returns 絞り込みがなければ undefined。
 */
export function runInScope(
  runId: AnySQLiteColumn,
  scope: MetricsScope,
): SQL | undefined {
  const condition = and(
    productMatches(scope.productId),
    scope.repository === undefined
      ? undefined
      : eq(runs.repository, scope.repository),
  );
  return condition === undefined
    ? undefined
    : sql`+${runId} in (select ${runs.id} from ${runs} inner join ${workItems} on ${workItems.id} = ${runs.workItemId} left join ${products} on ${ALIVE_PRODUCT} where ${condition})`;
}

// タスクが、プロダクトの絞り込みに入るかの条件。
function itemInProduct(
  workItemId: AnySQLiteColumn,
  productId: MetricsScope["productId"],
): SQL | undefined {
  const condition = productMatches(productId);
  return condition === undefined
    ? undefined
    : sql`+${workItemId} in (select ${workItems.id} from ${workItems} left join ${products} on ${ALIVE_PRODUCT} where ${condition})`;
}

/**
 * 監査が、絞り込みに入るかの条件。監査の数と、提案の行の両方に使う。
 *
 * プロダクトは監査のタスクの今の所属で、リポジトリは監査の実行が使ったもので決める。
 * 実行が複数あれば、統計の監査の観点と同じく、報告を持つ最新の実行で決める。報告がなければ、最新の実行で決める。
 * タスクのリポジトリの名前は、改名や登録で書き換わり、実行の記録と食い違うので、実行がない監査だけに使う。
 *
 * @param workItemId 監査のタスクの ID の列。
 * @param scope 絞り込み。
 * @returns 絞り込みがなければ undefined。
 */
export function auditInScope(
  workItemId: AnySQLiteColumn,
  scope: MetricsScope,
): SQL | undefined {
  const { productId, repository } = scope;
  return and(
    itemInProduct(workItemId, productId),
    repository === undefined
      ? undefined
      : sql`coalesce((select ${runs.repository} from ${runs} where ${runs.workItemId} = ${workItemId} order by ${runs.report} is not null desc, ${runs.startedAt} desc, ${runs.attempt} desc limit 1), (select ${workItems.repository} from ${workItems} where ${workItems.id} = ${workItemId})) = ${repository}`,
  );
}

/**
 * やり直しの履歴の行が、絞り込みに入るかの条件。`work_item_status_changes` を読む問い合わせで使う。
 *
 * やり直しの行は実行を持たないので、プロダクトはタスクで、リポジトリはやり直す前の最後の実行で決める。
 *
 * @param scope 絞り込み。
 * @returns 絞り込みがなければ undefined。
 */
export function retryInScope(scope: MetricsScope): SQL | undefined {
  const { productId, repository } = scope;
  return and(
    itemInProduct(workItemStatusChanges.workItemId, productId),
    repository === undefined
      ? undefined
      : sql`(select ${runs.repository} from ${runs} where ${runs.workItemId} = ${workItemStatusChanges.workItemId} and ${runs.startedAt} <= ${workItemStatusChanges.changedAt} order by ${runs.startedAt} desc, ${runs.attempt} desc limit 1) = ${repository}`,
  );
}
