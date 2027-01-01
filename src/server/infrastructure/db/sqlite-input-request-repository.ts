import {
  and,
  asc,
  count,
  desc,
  eq,
  getTableColumns,
  inArray,
  isNotNull,
  isNull,
  sql,
} from "drizzle-orm";
import { z } from "zod";

import type { InputRequestRepository } from "@/server/application/ports/input-request-repository";
import { storedDecisionEntry } from "@/server/domain/decision-entry";
import type {
  InputRequest,
  InputRequestFacts,
} from "@/server/domain/input-request";
import { isFailureKind } from "@/server/domain/run";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  inputRequests,
  runs,
  workItems,
} from "@/server/infrastructure/db/schema";
import { parseStoredBrief } from "@/server/infrastructure/input-brief-format";

// 保存した事実の形。読み戻すときに確かめる。
const countSchema = z.number().int().nonnegative();
const pathsSchema = z.array(z.string());

const factsSchema = z.strictObject({
  failedCheck: z.string().nullable(),
  fixCount: countSchema,
  fixLimit: countSchema,
  activeMs: z.number().nonnegative(),
  costUsd: z.number().nonnegative(),
  // 後から足した欄(金額の上限、金額が縛ったか、直しを始めなかったか)は、持たない前の記録を、値なし(null か false)で読む。
  budgetUsd: z.number().positive().nullable().default(null),
  budgetLow: z.boolean().default(false),
  fixNotStarted: z.boolean().default(false),
  headSha: z.string().nullable(),
  changes: z
    .strictObject({
      files: countSchema,
      additions: countSchema,
      deletions: countSchema,
      paths: pathsSchema,
      omitted: countSchema,
    })
    .nullable(),
  uncommitted: z
    .strictObject({ paths: pathsSchema, omitted: countSchema })
    .nullable(),
  reviewFlags: z
    .array(
      z.strictObject({
        reason: z.string(),
        paths: pathsSchema,
        // 省いた数を別の欄に持つ前の記録は、この欄がない。
        omitted: countSchema.optional(),
      }),
    )
    .nullable(),
});

/**
 * 事実を、保存する JSON の文字列にする。
 *
 * 止まりの行を書く2か所(ここの保存先と、止まりをタスクの状態と一緒に書く保存先)が使う。
 *
 * @param facts 止まったときに確かめた事実。
 */
export function stringifyFacts(facts: InputRequestFacts): string {
  return JSON.stringify(facts);
}

/**
 * 保存した事実を読み戻す。形が合わなければ undefined を返す。
 *
 * 事実が読めなくても、止まり全体は読めるようにする。人が補足を渡して続けられなくなるのを防ぐため。
 *
 * @param text 保存した JSON の文字列。
 * @returns 事実。JSON でないか、形が合わなければ undefined。
 */
export function parseStoredFacts(text: string): InputRequestFacts | undefined {
  try {
    const parsed = factsSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

type InputRequestRow = typeof inputRequests.$inferSelect;

// 失敗の種類は、DB では検査しない文字列なので、読み戻すときに確かめる。
// 不正な値の行を黙って飛ばさず、行の ID を付けて止める。
function toInputRequest(row: InputRequestRow): InputRequest {
  const {
    failureKind,
    facts: storedFacts,
    brief,
    answeredEntry,
    ...rest
  } = row;
  if (!isFailureKind(failureKind)) {
    throw new Error(
      `Invalid input request row ${row.id}: failureKind invalid_value`,
    );
  }
  const facts = parseStoredFacts(storedFacts);
  return {
    ...rest,
    failureKind,
    facts: facts ?? null,
    factsUnreadable: facts === undefined,
    brief: parseStoredBrief(brief),
    answeredEntry: storedDecisionEntry(answeredEntry),
  };
}

// 開いた止まり。続きの実行を始めておらず、閉じてもいない。
const OPEN = and(
  isNull(inputRequests.continuationRunId),
  isNull(inputRequests.closedAt),
);

// 人を待つ、または枠を待つ止まり。開いていて、タスクが入力待ちで、削除の印がない。
const WAITING = and(
  OPEN,
  eq(workItems.status, "awaiting_input"),
  isNull(workItems.deletedAt),
);

// `count()` の集計の結果を、数にする。集計は常に1行を返すので、足し合わせて、行がない場合の分岐を持たずに済ませる。
function countOf(rows: readonly { readonly n: number }[]): number {
  return rows.reduce((total, row) => total + row.n, 0);
}

/**
 * 答えを外すときに書く値。MCP の入口から渡した補足は、一緒に消す。
 *
 * 補足を残すのは、戻した後の欄に、初めの値として出すためである。
 * エージェントの補足が残ると、人がそのまま「続ける」を押したときに、人の補足として届くので、残すのは、画面とデバイスと CLI の補足だけにする。
 */
export const UNANSWERED = {
  answeredAt: null,
  answeredEntry: null,
  note: sql`CASE WHEN ${eq(inputRequests.answeredEntry, "mcp")} THEN NULL ELSE ${inputRequests.note} END`,
};

/**
 * SQLite に保存する `InputRequestRepository` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 入力待ちの止まりの保存先。
 */
export function createSqliteInputRequestRepository(
  db: AppDatabase,
): InputRequestRepository {
  // タスクの状態と削除の印で絞る問い合わせの元。止まりの列だけを読む。
  const waitingRows = () =>
    db
      .select(getTableColumns(inputRequests))
      .from(inputRequests)
      .innerJoin(workItems, eq(workItems.id, inputRequests.workItemId));
  const countWaiting = () =>
    db
      .select({ n: count() })
      .from(inputRequests)
      .innerJoin(workItems, eq(workItems.id, inputRequests.workItemId));
  return {
    findOpen(workItemId) {
      const row = db
        .select()
        .from(inputRequests)
        .where(and(eq(inputRequests.workItemId, workItemId), OPEN))
        .get();
      return row === undefined ? undefined : toInputRequest(row);
    },

    findByRunId(runId) {
      const row = db
        .select()
        .from(inputRequests)
        .where(eq(inputRequests.runId, runId))
        .get();
      return row === undefined ? undefined : toInputRequest(row);
    },

    findByContinuationRunId(runId) {
      const row = db
        .select()
        .from(inputRequests)
        .where(eq(inputRequests.continuationRunId, runId))
        .get();
      return row === undefined ? undefined : toInputRequest(row);
    },

    listByWorkItem(workItemId) {
      return db
        .select()
        .from(inputRequests)
        .where(eq(inputRequests.workItemId, workItemId))
        .orderBy(desc(inputRequests.askedAt), desc(inputRequests.id))
        .all()
        .map(toInputRequest);
    },

    listUnanswered() {
      return waitingRows()
        .where(and(WAITING, isNull(inputRequests.answeredAt)))
        .orderBy(asc(inputRequests.askedAt), asc(inputRequests.id))
        .all()
        .map(toInputRequest);
    },

    listAnswered() {
      return waitingRows()
        .where(and(WAITING, isNotNull(inputRequests.answeredAt)))
        .orderBy(asc(inputRequests.answeredAt), asc(inputRequests.id))
        .all()
        .map(toInputRequest);
    },

    countUnanswered() {
      return countOf(
        countWaiting()
          .where(and(WAITING, isNull(inputRequests.answeredAt)))
          .all(),
      );
    },

    countAnswered() {
      return countOf(
        countWaiting()
          .where(and(WAITING, isNotNull(inputRequests.answeredAt)))
          .all(),
      );
    },

    continuedEntriesOn(ownerRunId) {
      return db
        .select({ entry: inputRequests.answeredEntry })
        .from(inputRequests)
        .innerJoin(runs, eq(runs.id, inputRequests.continuationRunId))
        .where(eq(runs.continuesRunId, ownerRunId))
        .all()
        .map(({ entry }) => storedDecisionEntry(entry));
    },

    recordBrief(id, brief) {
      db.update(inputRequests)
        .set({ brief: JSON.stringify(brief) })
        .where(and(eq(inputRequests.id, id), isNull(inputRequests.brief)))
        .run();
    },

    close(id, at) {
      // 確かめと書き込みを1つの文で行うので、間に別の書き込みは入らない。
      const written = db
        .update(inputRequests)
        .set({ closedAt: at })
        .where(and(eq(inputRequests.id, id), OPEN))
        .returning({ id: inputRequests.id })
        .all();
      return written.length > 0;
    },

    reopen(id) {
      // タスクの今の状態を見て、書く内容を決める。見てから書くまでの間に、別の書き込みが入らないよう、1つのトランザクションにする。
      db.transaction(
        (tx) => {
          const closedOf = (status: string) =>
            and(
              eq(inputRequests.id, id),
              isNull(inputRequests.continuationRunId),
              isNotNull(inputRequests.closedAt),
              inArray(
                inputRequests.workItemId,
                tx
                  .select({ id: workItems.id })
                  .from(workItems)
                  .where(eq(workItems.status, status)),
              ),
            );
          // 入力待ちのままなら、答えごと元に戻す。
          tx.update(inputRequests)
            .set({ closedAt: null })
            .where(closedOf("awaiting_input"))
            .run();
          // 閉じている間に中止されていれば、答えを外す。中止は、止まりが閉じていて、答えを外せなかったため。
          // 答えが残ると、中止を元に戻したときに、人が「続ける」を押さずに続きが始まる。人の補足は残す(`UNANSWERED`)。
          tx.update(inputRequests)
            .set({ closedAt: null, ...UNANSWERED })
            .where(closedOf("canceled"))
            .run();
        },
        { behavior: "immediate" },
      );
    },

    answer(id, note, at, entry) {
      // 確かめと書き込みを1つの文で行うので、間に別の書き込みは入らない。
      const written = db
        .update(inputRequests)
        .set({ note, answeredAt: at, answeredEntry: entry })
        .where(
          and(
            eq(inputRequests.id, id),
            OPEN,
            isNull(inputRequests.answeredAt),
            inArray(
              inputRequests.workItemId,
              db
                .select({ id: workItems.id })
                .from(workItems)
                .where(eq(workItems.status, "awaiting_input")),
            ),
          ),
        )
        .returning({ id: inputRequests.id })
        .all();
      return written.length > 0;
    },
  };
}
