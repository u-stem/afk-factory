import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";

import type { WorkItemSplitRepository } from "@/server/application/ports/work-item-split-repository";
import {
  isWorkItemStatus,
  type WorkItemStatus,
} from "@/server/domain/work-item";
import type { ChildState, SplitChild } from "@/server/domain/work-item-split";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  runs,
  workItems,
  workItemSplitChildren,
  workItemSplits,
} from "@/server/infrastructure/db/schema";

// サブタスクの行の、順番の並びの列(`depends_on` と `criteria`)の形。
const numbersSchema = z.array(z.number().int());

// JSON の列を読む。形が合わなければ、行の ID を付けた例外を投げる。黙って行を飛ばさない。
function readNumbers(text: string, childId: string): readonly number[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    value = undefined;
  }
  const parsed = numbersSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error(`Work item split child ${childId} has an invalid list`);
  }
  return parsed.data;
}

// 分割のサブタスクの行を読み戻す。並びの列の形が合わなければ、例外を投げる。
function toSplitChild(
  row: typeof workItemSplitChildren.$inferSelect,
): SplitChild {
  return {
    childId: row.childId,
    parentId: row.parentId,
    order: row.order,
    dependsOn: readNumbers(row.dependsOn, row.childId),
    criteria: readNumbers(row.criteria, row.childId),
  };
}

// サブタスクの状態を読む。読めない状態のサブタスクは、例外を投げずに、着手待ちとして返す。完了にもマージ済みにも数えないためである。
// 1行が壊れているだけで、一覧と着手の回の全体を止めないため。親の完了の判断(`finishParentWhenChildrenDone`)と同じく、完了とみなさない。
const statusOf = (status: string): WorkItemStatus =>
  isWorkItemStatus(status) ? status : "todo";

/**
 * SQLite に保存する `WorkItemSplitRepository` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns タスクの分割の保存先。
 */
export function createSqliteWorkItemSplitRepository(
  db: AppDatabase,
): WorkItemSplitRepository {
  return {
    findByParent(parentId) {
      return db
        .select()
        .from(workItemSplits)
        .where(eq(workItemSplits.parentId, parentId))
        .get();
    },

    listParentsAmong(ids) {
      if (ids.length === 0) return new Set();
      return new Set(
        db
          .select({ parentId: workItemSplits.parentId })
          .from(workItemSplits)
          .where(inArray(workItemSplits.parentId, [...ids]))
          .all()
          .map((row) => row.parentId),
      );
    },

    findParentOf(childId) {
      return db
        .select({ parentId: workItemSplitChildren.parentId })
        .from(workItemSplitChildren)
        .where(eq(workItemSplitChildren.childId, childId))
        .get()?.parentId;
    },

    listChildren(parentId) {
      return db
        .select()
        .from(workItemSplitChildren)
        .where(eq(workItemSplitChildren.parentId, parentId))
        .orderBy(asc(workItemSplitChildren.order))
        .all()
        .map(toSplitChild);
    },

    listChildStates(parentId) {
      // ごみ箱のサブタスクも読むので、削除の印で絞らない。
      return db
        .select({
          child: workItemSplitChildren,
          status: workItems.status,
          deletedAt: workItems.deletedAt,
        })
        .from(workItemSplitChildren)
        .innerJoin(workItems, eq(workItems.id, workItemSplitChildren.childId))
        .where(eq(workItemSplitChildren.parentId, parentId))
        .orderBy(asc(workItemSplitChildren.order))
        .all()
        .map(({ child, status, deletedAt }) => ({
          ...toSplitChild(child),
          status: statusOf(status),
          deleted: deletedAt !== null,
        }));
    },

    listChildStatesAmong(parentIds) {
      const states = new Map<string, ChildState[]>();
      if (parentIds.length === 0) return states;
      // 一覧の1回の読みで、すべての親のサブタスクを読む。ごみ箱のサブタスクも読むので、削除の印で絞らない。
      const rows = db
        .select({
          parentId: workItemSplitChildren.parentId,
          status: workItems.status,
          deletedAt: workItems.deletedAt,
        })
        .from(workItemSplitChildren)
        .innerJoin(workItems, eq(workItems.id, workItemSplitChildren.childId))
        .where(inArray(workItemSplitChildren.parentId, [...parentIds]))
        .orderBy(
          asc(workItemSplitChildren.parentId),
          asc(workItemSplitChildren.order),
        )
        .all();
      for (const { parentId, status, deletedAt } of rows) {
        const state = { status: statusOf(status), deleted: deletedAt !== null };
        const list = states.get(parentId);
        if (list === undefined) states.set(parentId, [state]);
        else list.push(state);
      }
      return states;
    },

    listChildLinks(parentId) {
      // ごみ箱のサブタスクも読むので、削除の印で絞らない。
      // 費用は、サブタスクの実行の分を足す。実行のないサブタスクも残すよう、外部結合にする。
      return db
        .select({
          child: workItemSplitChildren,
          number: workItems.number,
          title: workItems.title,
          status: workItems.status,
          deletedAt: workItems.deletedAt,
          costUsd: sql<number>`coalesce(sum(${runs.costUsd}), 0)`,
        })
        .from(workItemSplitChildren)
        .innerJoin(workItems, eq(workItems.id, workItemSplitChildren.childId))
        .leftJoin(runs, eq(runs.workItemId, workItemSplitChildren.childId))
        .where(eq(workItemSplitChildren.parentId, parentId))
        .groupBy(workItemSplitChildren.childId)
        .orderBy(asc(workItemSplitChildren.order))
        .all()
        .map(({ child, number, title, status, deletedAt, costUsd }) => {
          const { childId, order, dependsOn } = toSplitChild(child);
          return {
            id: childId,
            number,
            title,
            status: statusOf(status),
            order,
            dependsOn,
            deleted: deletedAt !== null,
            costUsd,
          };
        });
    },

    recordArrival(childId, { baseSha, headSha }) {
      // IMMEDIATE で始めるのは、読んでから書くまでの間に、ほかのサブタスクの着いた記録を入れさせないため。
      return db.transaction(
        (tx) => {
          const [own] = tx
            .update(workItemSplitChildren)
            .set({ arrivedBaseSha: baseSha, arrivedHeadSha: headSha })
            .where(eq(workItemSplitChildren.childId, childId))
            .returning({ parentId: workItemSplitChildren.parentId })
            .all();
          if (own === undefined) return undefined;
          return tx
            .select({
              order: workItemSplitChildren.order,
              title: workItems.title,
              status: workItems.status,
              deletedAt: workItems.deletedAt,
              arrivedBaseSha: workItemSplitChildren.arrivedBaseSha,
              arrivedHeadSha: workItemSplitChildren.arrivedHeadSha,
            })
            .from(workItemSplitChildren)
            .innerJoin(
              workItems,
              eq(workItems.id, workItemSplitChildren.childId),
            )
            .where(
              and(
                eq(workItemSplitChildren.parentId, own.parentId),
                ne(workItemSplitChildren.childId, childId),
              ),
            )
            .orderBy(asc(workItemSplitChildren.order))
            .all()
            .map((row) => ({
              order: row.order,
              title: row.title,
              status: statusOf(row.status),
              deleted: row.deletedAt !== null,
              arrival:
                row.arrivedBaseSha === null || row.arrivedHeadSha === null
                  ? null
                  : {
                      baseSha: row.arrivedBaseSha,
                      headSha: row.arrivedHeadSha,
                    },
            }));
        },
        { behavior: "immediate" },
      );
    },
  };
}
