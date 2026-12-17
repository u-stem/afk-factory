/**
 * ファクトリーが選んだ流れ(パターン)を、見本の項目に書く。
 *
 * 選ぶ判断は、偽の claude では作れない。実装の流れの項目のうち、Issue から足したものに、保存先の書き方(`chooseRoutedPattern`)で、選びを書く。
 * サーバーが選んだときと同じ書き方なので、選んだものと理由が、同じ形で詳細に出る。
 */

import { sql } from "drizzle-orm";

import type { RoutedPattern } from "@/server/domain/pattern-routing";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";

/** ファクトリーが選んだパターンと、その理由。理由がなければ null。 */
export type RoutedChoice = {
  readonly pattern: RoutedPattern;
  readonly reason: string | null;
};

/**
 * 待機中の項目に、ファクトリーが選んだパターンを書く。選ばなかったときは、判断を試みた印だけを書く。
 *
 * 印だけの項目は、判断を試みて何も選べなかった項目の形になる(パターンも選び手も空で、印が更新日時と同じ)。
 *
 * @param db 見本の DB の接続。
 * @param workItemId 項目の ID。
 * @param choice 選んだパターンと、その理由。選ばなかったときは null。
 * @throws 項目がないときと、書く条件(待機中で、誰も選んでいない)に当たらないとき。
 */
export function chooseRoutedPatternIn(
  db: AppDatabase,
  workItemId: string,
  choice: RoutedChoice | null,
): void {
  const items = createSqliteWorkItemRepository(db);
  const item = items.findById(workItemId);
  if (item === undefined) throw new Error(`No work item ${workItemId}`);
  if (choice === null) {
    if (!items.markPatternJudged(workItemId, item.updatedAt)) {
      throw new Error(
        `The attempt on ${workItemId} could not be marked (${item.status})`,
      );
    }
    return;
  }
  if (!items.chooseRoutedPattern(workItemId, item.updatedAt, choice)) {
    throw new Error(
      `The pattern of ${workItemId} could not be chosen (${item.status})`,
    );
  }
}

/**
 * 見本の DB を、パスから開いて、ファクトリーが選んだパターンを書く。サーバーが動いている間に呼んでよい(`seedAuditableItemAt` と同じ)。
 *
 * @param databasePath 見本の DB のパス。
 * @param workItemId 項目の ID。
 * @param choice 選んだパターンと、その理由。選ばなかったときは null。
 */
export function chooseRoutedPatternAt(
  databasePath: string,
  workItemId: string,
  choice: RoutedChoice | null,
): void {
  const db = openDatabase(databasePath);
  try {
    db.run(sql`PRAGMA busy_timeout = 5000`);
    chooseRoutedPatternIn(db, workItemId, choice);
  } finally {
    db.$client.close();
  }
}
