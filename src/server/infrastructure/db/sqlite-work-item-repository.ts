import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";

import type {
  MoveResult,
  StatusChange,
  WorkItemRepository,
} from "@/server/application/ports/work-item-repository";
import type { FinishedGroup } from "@/server/domain/finished-group";
import { isFlowPattern, isPatternChooser } from "@/server/domain/flow-pattern";
import { byDocument, GATE_DOCUMENTS } from "@/server/domain/gate-document";
import { isOneOf } from "@/server/domain/is-one-of";
import { isIssueClosureReason } from "@/server/domain/issue-closure";
import { needsPatternJudgement } from "@/server/domain/pattern-routing";
import { ownsWorkTree } from "@/server/domain/run";
import type { Result } from "@/server/domain/validation";
import {
  FINISHED_WORK_ITEM_STATUSES,
  isWorkItemKind,
  isWorkItemStatus,
  type NewWorkItem,
  restoreWorkItem,
  restoreWorkItemSummary,
  storedPatternOf,
  UNFINISHED_WORK_ITEM_STATUSES,
  WORK_ITEM_SOURCES,
  type WorkItemKind,
  type WorkItemSource,
  type WorkItemStatus,
} from "@/server/domain/work-item";
import type {
  NewWorkItemImage,
  WorkItemImageFailure,
} from "@/server/domain/work-item-image";
import { planMove } from "@/server/domain/work-item-order";
import {
  type SearchTerm,
  searchTermsOf,
} from "@/server/domain/work-item-search";
import { allChildrenDone } from "@/server/domain/work-item-split";
import {
  canTransition,
  isStatusChangeReason,
} from "@/server/domain/work-item-status";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  auditProposalSightings,
  auditProposalWorkItems,
  audits,
  changeRequestEntries,
  changeRequests,
  ciRepairs,
  counters,
  designRedos,
  githubComments,
  githubIssueClosures,
  githubIssues,
  githubPosts,
  githubPullRequests,
  improvementProposals,
  inputRequests,
  prClaimChecks,
  prePrLaterResolutions,
  prePrReviewCoordinations,
  prePrReviewFixes,
  prePrReviewReaders,
  prePrReviews,
  products,
  pullRequestReviewComments,
  pullRequestReviewPosts,
  pullRequestReviewReplies,
  pullRequestReviews,
  pullRequestReviewThreadResolves,
  requirementsRedos,
  reviewFindingHandoffs,
  reviewHandoffs,
  runApiCalls,
  runCleanups,
  runDesignMockups,
  runDesignRefutations,
  runDesigns,
  runLaunches,
  runMutationTests,
  runRecordings,
  runRequirements,
  runs,
  runSessions,
  workItemImageFailures,
  workItemImages,
  workItems,
  workItemSplitChildren,
  workItemSplits,
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";
import { recordAuditSightings } from "@/server/infrastructure/db/sqlite-audit-proposal-store";
import { stringifyFacts } from "@/server/infrastructure/db/sqlite-input-request-repository";
import { scheduleCleanupIn } from "@/server/infrastructure/db/sqlite-run-cleanup-repository";
import {
  gateRedoRunRow,
  newRunRow,
  toRunSet,
} from "@/server/infrastructure/db/sqlite-run-repository";
import { detachChecksOfItems } from "@/server/infrastructure/db/sqlite-scheduled-check-store";

// 作業項目の通し番号の、`counters` での名前。マイグレーション 0010 の SQL と同じ値にする。
const WORK_ITEM_NUMBER = "work_item_number";

// 新しい項目を末尾に置く。空の表では 0 になる。
// INSERT の文の中で読むので、読んでから書くまでの間に、他の書き込みは入らない。
// 削除の印を付けた行も数える。消した行の並び順を新しい行が使うと、戻したときに同じ並び順が2つできるため。
const NEXT_POSITION = sql<number>`(SELECT COALESCE(MAX(${workItems.position}), -1) + 1 FROM ${workItems})`;

// 不正な値の行を黙って飛ばさず、行の ID を付けて止める。API は 500 を返す。
function unwrap<T>(result: Result<T>, id: string): T {
  if (result.ok) return result.value;
  const reasons = result.errors
    .map((error) => `${error.field} ${error.code}`)
    .join(", ");
  throw new Error(`Invalid work item row ${id}: ${reasons}`);
}

// 作業項目に、生きているプロダクトだけを結ぶ条件。消したプロダクトは結ばれず、結んだ列が NULL になる。
// 効いているプロダクト(effectiveProductId)は、この条件で結んだ `products.id` からだけ作る(list と findById)。
const ALIVE_PRODUCT = and(
  eq(products.id, workItems.productId),
  isNull(products.deletedAt),
);

// 設計から分けたサブ項目か。サブ項目の表に行があるかで決める。
// 親を完全に消すとサブ項目の行も消えるので(`purgeDeletedBefore`)、残ったサブ項目は偽になり、ふつうの項目として扱う。
const IS_SPLIT_CHILD =
  sql`EXISTS (SELECT 1 FROM ${workItemSplitChildren} WHERE ${workItemSplitChildren.childId} = ${workItems.id})`.mapWith(
    Boolean,
  );

// 詳細で読む列。`deleted_at` を作業項目の値に混ぜないよう、名指しで読む。
// `products.id` を読むので、必ず `.leftJoin(products, ALIVE_PRODUCT)` と一緒に使う。結ばずに使うと、効いているプロダクトが壊れる。
const ITEM_COLUMNS = {
  id: workItems.id,
  number: workItems.number,
  title: workItems.title,
  kind: workItems.kind,
  description: workItems.description,
  productId: workItems.productId,
  repository: workItems.repository,
  position: workItems.position,
  source: workItems.source,
  status: workItems.status,
  causedBy: workItems.causedByWorkItemId,
  pattern: workItems.pattern,
  patternChosenBy: workItems.patternChosenBy,
  patternReason: workItems.patternReason,
  patternHardToUndo: workItems.patternHardToUndo,
  patternJudgedAt: workItems.patternJudgedAt,
  textUpdatedAt: workItems.textUpdatedAt,
  finishedAt: workItems.finishedAt,
  startAfter: workItems.startAfter,
  recording: workItems.recording,
  createdAt: workItems.createdAt,
  updatedAt: workItems.updatedAt,
  effectiveProductId: products.id,
  splitChild: IS_SPLIT_CHILD,
};

// 一覧で読む列。説明と更新日時は読まない。
// `products.id` を読むので、`ITEM_COLUMNS` と同じく、必ず `.leftJoin(products, ALIVE_PRODUCT)` と一緒に使う。
const SUMMARY_COLUMNS = {
  id: workItems.id,
  number: workItems.number,
  title: workItems.title,
  kind: workItems.kind,
  position: workItems.position,
  repository: workItems.repository,
  source: workItems.source,
  status: workItems.status,
  startAfter: workItems.startAfter,
  createdAt: workItems.createdAt,
  effectiveProductId: products.id,
  finishedAt: workItems.finishedAt,
};

/** 生きている(削除の印のない)作業項目の条件。 */
export const ALIVE = isNull(workItems.deletedAt);

// パターンを、誰も選んでいない行。
const PATTERN_UNCHOSEN = and(
  isNull(workItems.pattern),
  isNull(workItems.patternChosenBy),
);

// ファクトリーが、パターンの判断を始められる行。着手待ちの行だけである。
const PATTERN_UNSETTLED = and(eq(workItems.status, "todo"), PATTERN_UNCHOSEN);

// ファクトリーが、始めた判断の終わり(選びか、印の取り消し)を書ける行。
// 判断の途中で保留にされても、保留を解いた後の着手に効くよう、保留の行にも書く。
const PATTERN_SETTLEABLE = and(
  inArray(workItems.status, ["todo", "on_hold"]),
  PATTERN_UNCHOSEN,
);

// 終わった(完了か中止の)行。
const FINISHED = inArray(workItems.status, FINISHED_WORK_ITEM_STATUSES);

// 終わった項目の、組ごとの条件。
const REVIEW: WorkItemKind = "review";
const AUDIT: WorkItemSource = "audit";
const IN_GROUP = {
  work: and(ne(workItems.kind, REVIEW), ne(workItems.source, AUDIT)),
  reviews: eq(workItems.kind, REVIEW),
  audits: eq(workItems.source, AUDIT),
} as const satisfies Record<FinishedGroup, unknown>;

/** 終わっていない(完了でも中止でもない)作業項目の条件。 */
export const UNFINISHED = notInArray(workItems.status, [
  ...FINISHED_WORK_ITEM_STATUSES,
]);

// `count()` の集計の結果を、数にする。集計は常に1行を返すので、足し合わせて、行がない場合の分岐を持たずに済ませる。
function countOf(rows: readonly { readonly n: number }[]): number {
  return rows.reduce((total, row) => total + row.n, 0);
}

// drizzle の bun:sqlite のトランザクションの引数の型。
type Transaction = Parameters<Parameters<AppDatabase["transaction"]>[0]>[0];

// 遷移の表にない組は、例外を投げる。
// 表にない組は呼び出しの誤りで、状態が変わっていたための負け(false を返す)とは別物のため、false にはしない。
function assertTransition(
  id: string,
  from: WorkItemStatus,
  to: WorkItemStatus,
  reason: StatusChange["reason"],
): void {
  if (!canTransition(from, to, reason)) {
    throw new Error(
      `Work item ${id} cannot change its status from ${from} to ${to}`,
    );
  }
}

// 状態を書いた行を、履歴に1行足し、一緒に移す実行の変更を書く。状態を書いたのと同じトランザクションの中で呼ぶ。
// 表にない組は、トランザクションの中で例外にするので、書いた状態も戻る。
// `setStatus` と `finish` は、書く前にも確かめる。今の状態が違って false になる呼び出しでも、誤りを見つけるため。
// ここの確かめは、`startRevision` などの複数の行を書く遷移と、ほかの保存先が直に呼ぶ書き込みのために残す。
export function recordStatusChange(
  tx: Transaction,
  id: string,
  from: WorkItemStatus,
  to: WorkItemStatus,
  change: StatusChange,
): void {
  assertTransition(id, from, to, change.reason);
  // drizzle は、書く列が1つもない更新を例外にする。書く値のない変更は、実行に触れない。
  if (
    change.run !== undefined &&
    change.runId !== null &&
    Object.values(change.run).some((value) => value !== undefined)
  ) {
    tx.update(runs)
      .set(toRunSet(change.run))
      .where(eq(runs.id, change.runId))
      .run();
  }
  // 書く列のない変更は、`run` と同じく、触れない。
  if (
    change.otherRun !== undefined &&
    Object.values(change.otherRun.changes).some((value) => value !== undefined)
  ) {
    tx.update(runs)
      .set(toRunSet(change.otherRun.changes))
      .where(eq(runs.id, change.otherRun.id))
      .run();
  }
  // 要件か設計の承認は、文書の行に1回だけ書く。すでに承認があれば、書き換えない。
  if (change.approval !== undefined && change.runId !== null) {
    const approved = {
      approvedAt: change.at,
      approvedDigest: change.approval.digest,
    };
    const runId = change.runId;
    byDocument(change.approval.document, {
      requirements: () =>
        tx
          .update(runRequirements)
          .set(approved)
          .where(
            and(
              eq(runRequirements.runId, runId),
              isNull(runRequirements.approvedDigest),
            ),
          )
          .run(),
      design: () =>
        tx
          .update(runDesigns)
          .set(approved)
          .where(
            and(eq(runDesigns.runId, runId), isNull(runDesigns.approvedDigest)),
          )
          .run(),
    });
    // 設計の承認と一緒に承認する要件は、別の実行の行のことがある。
    const together = change.approval.requirements;
    if (together !== undefined) {
      tx.update(runRequirements)
        .set({ approvedAt: change.at, approvedDigest: together.digest })
        .where(
          and(
            eq(runRequirements.runId, together.runId),
            isNull(runRequirements.approvedDigest),
          ),
        )
        .run();
    }
  }
  // 項目が、並んでいる依頼を始められない状態へ移るときは、並んでいる依頼を取り下げる。取り下げは、実行を始めていない依頼にだけ効く。
  if (change.withdrawRequests === true) {
    tx.update(changeRequests)
      .set({ withdrawnAt: change.at })
      .where(
        and(
          eq(changeRequests.workItemId, id),
          isNull(changeRequests.runId),
          isNull(changeRequests.withdrawnAt),
        ),
      )
      .run();
  }
  // 監査の報告が確定したときは、項目の、指摘が改善案に当たった記録を書き直す。
  if (change.auditSightings !== undefined) {
    recordAuditSightings(tx, {
      workItemId: id,
      at: change.at,
      sightings: change.auditSightings,
      unreadable: change.auditUnreadable ?? 0,
    });
  }
  // 項目の開いた止まり(続きの実行も、閉じた時刻もない止まり)に、変更を当てる。
  if (change.inputRequests !== undefined) {
    tx.update(inputRequests)
      .set(
        change.inputRequests === "unanswer"
          ? { answeredAt: null }
          : { closedAt: change.at },
      )
      .where(
        and(
          eq(inputRequests.workItemId, id),
          isNull(inputRequests.continuationRunId),
          isNull(inputRequests.closedAt),
        ),
      )
      .run();
  }
  // やり直しで着手待ちへ戻すときは、ファクトリーがパターンを選び直せるようにする。更新日時は変えない。
  // 判断の印は、いつも消す。ファクトリーが選んだ既定のパターンも消す。選んだ既定でないパターンと、人の選びは残す。
  if (change.resetPatternJudgement === true) {
    tx.update(workItems)
      .set({ patternJudgedAt: null })
      .where(eq(workItems.id, id))
      .run();
    tx.update(workItems)
      .set({
        patternChosenBy: null,
        patternReason: null,
        patternHardToUndo: null,
      })
      .where(
        and(
          eq(workItems.id, id),
          eq(workItems.patternChosenBy, "factory"),
          isNull(workItems.pattern),
        ),
      )
      .run();
  }
  // 元の Issue を閉じる予定を足す。元が Issue でない項目は、Issue の行を持たないので、何も足さない。同じ Issue の予定は、1つまでである。
  // 閉じた理由は、状態の履歴の理由と同じ値で、予定の行に書く。閉じた後のコメントが、理由を書き分けるため。
  if (change.closeIssue === true) {
    const reason = change.reason;
    if (!isIssueClosureReason(reason)) {
      throw new Error(`Status change reason ${reason} cannot close an Issue`);
    }
    const issue = tx
      .select({ id: githubIssues.githubNodeId })
      .from(githubIssues)
      .where(eq(githubIssues.workItemId, id))
      .get();
    if (issue !== undefined) {
      tx.insert(githubIssueClosures)
        .values({ githubNodeId: issue.id, requestedAt: change.at, reason })
        .onConflictDoNothing()
        .run();
    }
  }
  tx.insert(workItemStatusChanges)
    .values({
      workItemId: id,
      fromStatus: from,
      toStatus: to,
      changedAt: change.at,
      runId: change.runId,
      reason: change.reason,
      actor: change.actor,
    })
    .run();
  if (change.cleanup?.kind === "schedule") {
    scheduleCleanupIn(tx, change.cleanup.cleanup);
  }
  if (change.cleanup?.kind === "forget") {
    tx.delete(runCleanups)
      .where(eq(runCleanups.runId, change.cleanup.runId))
      .run();
  }
  if (to === "done") finishParentIfChildrenDone(tx, id, change.at);
}

// 分けたサブ項目が完了へ移ったときに、親を確かめる。
// サブ項目の状態は、呼ぶ側が書いた後なので、今のサブ項目の状態が完了として読める。サブ項目は、さらに分けない(`isSplittable`)ので、確かめは1段で足りる。
function finishParentIfChildrenDone(
  tx: Transaction,
  childId: string,
  at: Date,
): void {
  const link = tx
    .select({ parentId: workItemSplitChildren.parentId })
    .from(workItemSplitChildren)
    .where(eq(workItemSplitChildren.childId, childId))
    .get();
  if (link !== undefined) finishParentWhenChildrenDone(tx, link.parentId, at);
}

// まだ完全には消せない親。終わっていないサブ項目の実行が、親の要件と設計を読むため(`findSplitParentRecords`)。
// ごみ箱のサブ項目も、この回で消えないなら数える。人が戻せるためである。
// 失敗のサブ項目は、やり直せるので数える。中止のサブ項目は数えない。数えると、中止のサブ項目を消すまで、親を消せないためである。
function parentsStillNeeded(tx: Transaction, threshold: Date) {
  const child = alias(workItems, "child");
  return tx
    .select({ id: workItemSplitChildren.parentId })
    .from(workItemSplitChildren)
    .innerJoin(child, eq(child.id, workItemSplitChildren.childId))
    .where(
      and(
        inArray(child.status, UNFINISHED_WORK_ITEM_STATUSES),
        or(isNull(child.deletedAt), gt(child.deletedAt, threshold)),
      ),
    );
}

// 親がサブ項目の完了待ちで、サブ項目がすべて完了なら、同じトランザクションで親を完了にする。サブ項目でも、分けていない項目でも、何もしない。
// 親の元の Issue を閉じる予定も足す。閉じるのは、背景の回(`close-issues.ts`)である。
// 中止か失敗のサブ項目か、ごみ箱のサブ項目が1つでもあれば、親は待ったままにする。人が決めるまで、自動では完了にしない。
// サブ項目が完了へ移るときのほかに、親かサブ項目をごみ箱から戻すときと、サブ項目を完全に消したときにも呼ぶ。
// どれも、サブ項目はもう完了へ移らないので、ここで確かめないと、親を完了にする機会が来ないため。
function finishParentWhenChildrenDone(
  tx: Transaction,
  parentId: string,
  at: Date,
): void {
  // ごみ箱のサブ項目も読む。ごみ箱のサブ項目は、完了していても、完了とみなさない(`allChildrenDone`)。
  const rows = tx
    .select({ status: workItems.status, deletedAt: workItems.deletedAt })
    .from(workItemSplitChildren)
    .innerJoin(workItems, eq(workItems.id, workItemSplitChildren.childId))
    .where(eq(workItemSplitChildren.parentId, parentId))
    .all();
  // 読めない状態のサブ項目は、完了とみなさない。黙って数から外すと、残りのサブ項目だけで親を完了にしてしまうため。
  const children = rows.flatMap((row) =>
    isWorkItemStatus(row.status)
      ? [{ status: row.status, deleted: row.deletedAt !== null }]
      : [],
  );
  if (children.length !== rows.length || !allChildrenDone(children)) return;
  const finished = tx
    .update(workItems)
    .set({ status: "done", finishedAt: at })
    .where(
      and(
        eq(workItems.id, parentId),
        eq(workItems.status, "awaiting_children"),
        // ごみ箱の親は、完了にせず、元の Issue を閉じる予定も足さない。
        isNull(workItems.deletedAt),
      ),
    )
    .returning({ id: workItems.id })
    .all();
  if (finished.length === 0) return;
  recordStatusChange(tx, parentId, "awaiting_children", "done", {
    at,
    actor: "factory",
    reason: "children_done",
    runId: null,
    withdrawRequests: true,
    closeIssue: true,
  });
}

// 消す予定の片付けが、もうないか。片付けが予定を取り出した後に、状態だけを戻さないため。
function lostCleanup(tx: Transaction, change: StatusChange): boolean {
  if (change.cleanup?.kind !== "forget") return false;
  return (
    tx
      .select({ runId: runCleanups.runId })
      .from(runCleanups)
      .where(eq(runCleanups.runId, change.cleanup.runId))
      .get() === undefined
  );
}

/**
 * 作業項目を1行足す。並び順は末尾の値を、通し番号は次の値を振る。
 *
 * 番号を進めてから項目を書くまでの間に、別の書き込みが入らないよう、呼ぶ側のトランザクションの中で呼ぶ。
 * 項目と一緒に書くものがあるときは、そのトランザクションに含める(Issue から足す項目と、その記録など)。
 *
 * @param tx 呼ぶ側のトランザクション。
 * @param item 足す項目。
 * @param images 項目に付ける画像。並びは、付ける順。
 * @param imageFailures Issue から取り込めなかった画像の、理由ごとの枚数。理由は重ならない。
 * @returns 振った通し番号。
 */
export function insertWorkItem(
  tx: Transaction,
  item: NewWorkItem,
  images: readonly NewWorkItemImage[] = [],
  imageFailures: readonly WorkItemImageFailure[] = [],
): number {
  // 最後に振った番号を1つ進め、進めた値をこの項目の番号にする。
  const counter = tx
    .insert(counters)
    .values({ name: WORK_ITEM_NUMBER, lastValue: 1 })
    .onConflictDoUpdate({
      target: counters.name,
      set: { lastValue: sql`${counters.lastValue} + 1` },
    })
    .returning({ value: counters.lastValue })
    .get();
  tx.insert(workItems)
    .values({
      id: item.id,
      number: counter.value,
      title: item.title,
      kind: item.kind,
      description: item.description,
      productId: item.productId,
      repository: item.repository,
      position: NEXT_POSITION,
      source: item.source,
      status: item.status,
      causedByWorkItemId: item.causedBy,
      pattern: item.pattern ?? null,
      patternChosenBy: item.patternChosenBy ?? null,
      patternReason: item.patternReason ?? null,
      patternHardToUndo: item.patternHardToUndo ?? null,
      patternJudgedAt: item.patternJudgedAt ?? null,
      textUpdatedAt: item.textUpdatedAt ?? null,
      startAfter: item.startAfter ?? null,
      recording: item.recording ?? false,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
    })
    .run();
  for (const [position, image] of images.entries()) {
    tx.insert(workItemImages)
      .values({
        id: image.id,
        workItemId: item.id,
        position,
        mediaType: image.mediaType,
        byteSize: image.data.byteLength,
        createdAt: image.createdAt,
        sourceUrl: image.sourceUrl ?? null,
        data: Buffer.from(
          image.data.buffer,
          image.data.byteOffset,
          image.data.byteLength,
        ),
      })
      .run();
  }
  for (const { reason, count } of imageFailures) {
    tx.insert(workItemImageFailures)
      .values({ workItemId: item.id, reason, count })
      .run();
  }
  return counter.value;
}

const NUMBER_TEXT = sql<string>`CAST(${workItems.number} AS TEXT)`;

// 探す語の1つに当たる行。`instr` は、`%` と `_` をただの文字として比べる。`lower` は、半角の英字だけを小文字にする。
function matchesTerm({ text, digits }: SearchTerm) {
  const inTitle = sql`instr(lower(${workItems.title}), lower(${text})) > 0`;
  return digits === null
    ? inTitle
    : or(inTitle, sql`instr(${NUMBER_TEXT}, ${digits}) = 1`);
}

/**
 * SQLite に保存する `WorkItemRepository` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 作業項目の保存先。
 */
export function createSqliteWorkItemRepository(
  db: AppDatabase,
): WorkItemRepository {
  return {
    add(item, images) {
      // 番号を進めてから項目を書くまでの間に、別の書き込みが入らないよう、1つのトランザクションにする。
      // IMMEDIATE で始める理由は `move` と同じ。
      db.transaction((tx) => insertWorkItem(tx, item, images), {
        behavior: "immediate",
      });
    },

    listUnfinished() {
      return db
        .select(SUMMARY_COLUMNS)
        .from(workItems)
        .leftJoin(products, ALIVE_PRODUCT)
        .where(and(ALIVE, UNFINISHED))
        .orderBy(asc(workItems.position), asc(workItems.id))
        .all()
        .map((row) => unwrap(restoreWorkItemSummary(row), row.id));
    },

    listFinished({ limit, productId, after, group, search }) {
      const terms = searchTermsOf(search ?? "");
      const numbers = terms.flatMap((term) => term.digits ?? []);
      return db
        .select(SUMMARY_COLUMNS)
        .from(workItems)
        .leftJoin(products, ALIVE_PRODUCT)
        .where(
          and(
            ALIVE,
            FINISHED,
            productId === undefined ? undefined : eq(products.id, productId),
            group === undefined ? undefined : IN_GROUP[group],
            // 並びと同じ順(終わった時刻、番号の降順)で、位置より後ろの行。
            after === undefined
              ? undefined
              : or(
                  lt(workItems.finishedAt, after.finishedAt),
                  and(
                    eq(workItems.finishedAt, after.finishedAt),
                    lt(workItems.number, after.number),
                  ),
                ),
            ...terms.map(matchesTerm),
          ),
        )
        .orderBy(
          ...(numbers.length === 0
            ? []
            : [desc(inArray(NUMBER_TEXT, numbers))]),
          desc(workItems.finishedAt),
          desc(workItems.number),
        )
        .limit(limit)
        .all()
        .map((row) => unwrap(restoreWorkItemSummary(row), row.id));
    },

    countFinished() {
      const rows = db
        .select({ productId: products.id, count: count() })
        .from(workItems)
        .leftJoin(products, ALIVE_PRODUCT)
        .where(and(ALIVE, FINISHED))
        .groupBy(products.id)
        .all();
      return new Map(rows.map((row) => [row.productId, row.count]));
    },

    findById(id) {
      const row = db
        .select(ITEM_COLUMNS)
        .from(workItems)
        .leftJoin(products, ALIVE_PRODUCT)
        .where(and(eq(workItems.id, id), ALIVE))
        .get();
      return row === undefined ? undefined : unwrap(restoreWorkItem(row), id);
    },

    findIdByNumber(number) {
      return db
        .select({ id: workItems.id })
        .from(workItems)
        .where(and(eq(workItems.number, number), ALIVE))
        .get()?.id;
    },

    listDefects(causeId) {
      return db
        .select({
          id: workItems.id,
          number: workItems.number,
          title: workItems.title,
          status: workItems.status,
        })
        .from(workItems)
        .where(and(eq(workItems.causedByWorkItemId, causeId), ALIVE))
        .orderBy(asc(workItems.number))
        .all()
        .map((row) => {
          const { status } = row;
          // 状態は DB では検査しない文字列なので、読み戻すときに確かめる。
          if (!isWorkItemStatus(status)) {
            throw new Error(
              `Invalid work item row ${row.id}: status invalid_value`,
            );
          }
          return { ...row, status };
        });
    },

    update(id, values) {
      db.update(workItems)
        .set({
          title: values.title,
          kind: values.kind,
          description: values.description,
          productId: values.productId,
          repository: values.repository,
          causedByWorkItemId: values.causedBy,
          pattern: values.pattern,
          patternChosenBy: values.patternChosenBy,
          patternReason: values.patternReason,
          patternHardToUndo: values.patternHardToUndo,
          patternJudgedAt: values.patternJudgedAt,
          // 省くと、今の値を残す(文を変えない更新)。
          ...(values.textUpdatedAt === undefined
            ? {}
            : { textUpdatedAt: values.textUpdatedAt }),
          startAfter: values.startAfter,
          recording: values.recording,
          updatedAt: values.updatedAt,
        })
        .where(and(eq(workItems.id, id), ALIVE))
        .run();
    },

    markPatternJudged(id, readUpdatedAt) {
      // 読んだ更新日時を条件に含め、読んでから書くまでの間に文が変わっていれば、書かない。更新日時は変えない。
      const marked = db
        .update(workItems)
        .set({ patternJudgedAt: readUpdatedAt })
        .where(
          and(
            eq(workItems.id, id),
            ALIVE,
            PATTERN_UNSETTLED,
            eq(workItems.updatedAt, readUpdatedAt),
          ),
        )
        .returning({ id: workItems.id })
        .all();
      return marked.length > 0;
    },

    clearPatternJudged(id, readUpdatedAt) {
      // 印が、読んだ更新日時のものであることも条件にする。別の文の印を消さないため。更新日時は変えない。
      const cleared = db
        .update(workItems)
        .set({ patternJudgedAt: null })
        .where(
          and(
            eq(workItems.id, id),
            ALIVE,
            PATTERN_SETTLEABLE,
            eq(workItems.updatedAt, readUpdatedAt),
            eq(workItems.patternJudgedAt, readUpdatedAt),
          ),
        )
        .returning({ id: workItems.id })
        .all();
      return cleared.length > 0;
    },

    chooseRoutedPattern(
      id,
      readUpdatedAt,
      { kind, pattern, reason, hardToUndo },
    ) {
      // 種別を読んでから書くまでの間に、他の書き込みが入らないよう、1つのトランザクションにする。IMMEDIATE で始める理由は `move` と同じ。
      return db.transaction(
        (tx) => {
          const unchanged = and(
            eq(workItems.id, id),
            ALIVE,
            PATTERN_SETTLEABLE,
            eq(workItems.updatedAt, readUpdatedAt),
          );
          const row = tx
            .select({ kind: workItems.kind })
            .from(workItems)
            .where(unchanged)
            .get();
          if (row === undefined) return false;
          // 種別は DB では検査しない文字列なので、読み戻すときに確かめる。
          if (!isWorkItemKind(row.kind)) {
            throw new Error(`Invalid work item row ${id}: kind invalid_value`);
          }
          const stored = storedPatternOf(row.kind, pattern);
          if (stored === undefined) return false;
          return (
            tx
              .update(workItems)
              .set({
                kind,
                pattern: stored,
                patternChosenBy: "factory",
                patternReason: reason,
                patternHardToUndo: hardToUndo,
              })
              .where(unchanged)
              .returning({ id: workItems.id })
              .all().length > 0
          );
        },
        { behavior: "immediate" },
      );
    },

    markDeleted(id, deletedAt) {
      const marked = db
        .update(workItems)
        .set({ deletedAt })
        .where(and(eq(workItems.id, id), ALIVE))
        .returning({ id: workItems.id })
        .all();
      return marked.length > 0;
    },

    restore(id, restoredAt) {
      // 印を外すのと、親を完了にするかの確かめを、1つのトランザクションにする。IMMEDIATE で始める理由は `move` と同じ。
      return db.transaction(
        (tx) => {
          const found = tx
            .update(workItems)
            .set({ deletedAt: null })
            .where(eq(workItems.id, id))
            .returning({ id: workItems.id })
            .all();
          if (found.length === 0) return false;
          // ごみ箱にある間にサブ項目がすべて完了した親は、ここで完了にする。
          finishParentWhenChildrenDone(tx, id, restoredAt);
          // 完了のサブ項目を戻して、残りのサブ項目もすべて完了なら、その親を完了にする。ごみ箱のサブ項目は、完了とみなさないため。
          finishParentIfChildrenDone(tx, id, restoredAt);
          return true;
        },
        { behavior: "immediate" },
      );
    },

    purgeDeletedBefore(thresholdMs, nowMs) {
      // 印のない行は、NULL との比べが偽になるので消えない。
      // Date は、domain と application が Date の global を使わないので、ここで作る。
      const threshold = new Date(thresholdMs);
      // 外部キーが項目の削除を止めるので、先にその項目の履歴と修正依頼と実行を消す。同じトランザクションで消し、履歴や実行だけが消えた状態を残さない。
      // 実行の片付けの予定も、同じトランザクションで足す。実行の行だけが消え、worktree が残ったままにならないため。
      // IMMEDIATE で始める理由は `move` と同じ。
      return db.transaction(
        (tx) => {
          // 消す項目は、初めに1回だけ決める。下で親を完了にすると、残すと決めた親の条件が変わり、途中から消す側に入るため。
          const expiredIds = tx
            .select({ id: workItems.id })
            .from(workItems)
            .where(
              and(
                lte(workItems.deletedAt, threshold),
                notInArray(workItems.id, parentsStillNeeded(tx, threshold)),
              ),
            )
            .all()
            .map(({ id }) => id);
          if (expiredIds.length === 0) return 0;
          // 実行の行は消えるので、片付けに要る値をここで予定に写す。
          // 一時停止のままの実行の worktree とブランチも、ここで片付ける予定にする。
          const purgedRuns = tx
            .select({
              id: runs.id,
              repository: runs.repository,
              branch: runs.branch,
              originRunId: runs.originRunId,
              continuesRunId: runs.continuesRunId,
            })
            .from(runs)
            .where(inArray(runs.workItemId, expiredIds))
            .all();
          for (const run of purgedRuns) {
            scheduleCleanupIn(tx, {
              runId: run.id,
              repository: run.repository,
              branch: run.branch,
              removeRunFolder: true,
              // 修正の実行と続きの実行は、PR を作った実行や連なりの最初の実行と同じ worktree とブランチを使う。その実行の worktree を先に片付けさせるため、1ミリ秒遅らせる。
              // 先にブランチを消そうとすると、worktree が使っているブランチは消せず、失敗の記録が残る。
              dueAtMs: ownsWorkTree(run) ? nowMs : nowMs + 1,
            });
          }
          // 画像と、取り込めなかった画像の記録は、作業項目を指すので、先に消す。
          tx.delete(workItemImages)
            .where(inArray(workItemImages.workItemId, expiredIds))
            .run();
          tx.delete(workItemImageFailures)
            .where(inArray(workItemImageFailures.workItemId, expiredIds))
            .run();
          // 入力待ちの止まりは、実行と作業項目を指すので、先に消す。
          tx.delete(inputRequests)
            .where(inArray(inputRequests.workItemId, expiredIds))
            .run();
          // 分割のサブ項目の行は、サブ項目と親の分割を指すので、分割より先に消す。消す項目がサブ項目でも親でも消す。
          // 親だけを消すと、残ったサブ項目は親への結びを失う。サブ項目は、ふつうの項目として残る。
          // 分割の行は、親と、設計を書いた実行を指すので、実行より先に消す。
          // 消えるサブ項目の親のうち、消えずに残る親は、サブ項目の行を消した後に確かめ直す。残りのサブ項目がすべて完了なら、親を完了にするため。
          const waitingParents = tx
            .selectDistinct({ id: workItemSplitChildren.parentId })
            .from(workItemSplitChildren)
            .where(
              and(
                inArray(workItemSplitChildren.childId, expiredIds),
                notInArray(workItemSplitChildren.parentId, expiredIds),
              ),
            )
            .all();
          tx.delete(workItemSplitChildren)
            .where(
              or(
                inArray(workItemSplitChildren.childId, expiredIds),
                inArray(workItemSplitChildren.parentId, expiredIds),
              ),
            )
            .run();
          for (const parent of waitingParents) {
            finishParentWhenChildrenDone(tx, parent.id, new Date(nowMs));
          }
          tx.delete(workItemSplits)
            .where(inArray(workItemSplits.parentId, expiredIds))
            .run();
          // 定期の確認が見つけた問題と結果は、作業項目を指す。問題の行を残すかを、状態の履歴から決めるので、履歴より先に外す。
          detachChecksOfItems(tx, expiredIds);
          // 履歴と修正依頼は、実行と作業項目を指すので、先に消す。依頼の中身は、依頼を指すので、依頼より先に消す。受け取り記録は、実行を指すので、実行より先に消す。
          // 投稿の記録は、依頼と依頼の中身を指すので、それらより先に消す。
          tx.delete(workItemStatusChanges)
            .where(inArray(workItemStatusChanges.workItemId, expiredIds))
            .run();
          tx.delete(githubPosts)
            .where(
              inArray(
                githubPosts.changeRequestId,
                tx
                  .select({ id: changeRequests.id })
                  .from(changeRequests)
                  .where(inArray(changeRequests.workItemId, expiredIds)),
              ),
            )
            .run();
          // レビューの指摘の出どころは、依頼の中身を指すので、中身より先に消す。
          tx.delete(reviewFindingHandoffs)
            .where(
              inArray(
                reviewFindingHandoffs.entryId,
                tx
                  .select({ id: changeRequestEntries.id })
                  .from(changeRequestEntries)
                  .where(
                    inArray(
                      changeRequestEntries.changeRequestId,
                      tx
                        .select({ id: changeRequests.id })
                        .from(changeRequests)
                        .where(inArray(changeRequests.workItemId, expiredIds)),
                    ),
                  ),
              ),
            )
            .run();
          tx.delete(changeRequestEntries)
            .where(
              inArray(
                changeRequestEntries.changeRequestId,
                tx
                  .select({ id: changeRequests.id })
                  .from(changeRequests)
                  .where(inArray(changeRequests.workItemId, expiredIds)),
              ),
            )
            .run();
          // CI の失敗の記録は、修正依頼を指すので、それより先に消す。
          tx.delete(ciRepairs)
            .where(inArray(ciRepairs.workItemId, expiredIds))
            .run();
          tx.delete(changeRequests)
            .where(inArray(changeRequests.workItemId, expiredIds))
            .run();
          // 受け取り記録は、PR を作った実行を指すので、実行より先に消す。
          tx.delete(githubComments)
            .where(
              inArray(
                githubComments.originRunId,
                tx
                  .select({ id: runs.id })
                  .from(runs)
                  .where(inArray(runs.workItemId, expiredIds)),
              ),
            )
            .run();
          // レビューの投稿の記録と、行のコメントの記録は、レビューの実行ごとの記録を指すので、それより先に消す。コメントの記録は、投稿の記録を指すので、投稿の記録より先に消す。
          const purgedReviews = tx
            .select({ id: pullRequestReviews.id })
            .from(pullRequestReviews)
            .where(
              inArray(
                pullRequestReviews.runId,
                tx
                  .select({ id: runs.id })
                  .from(runs)
                  .where(inArray(runs.workItemId, expiredIds)),
              ),
            );
          const purgedPosts = tx
            .select({ id: pullRequestReviewPosts.id })
            .from(pullRequestReviewPosts)
            .where(inArray(pullRequestReviewPosts.reviewId, purgedReviews));
          tx.delete(pullRequestReviewComments)
            .where(inArray(pullRequestReviewComments.postId, purgedPosts))
            .run();
          tx.delete(pullRequestReviewPosts)
            .where(inArray(pullRequestReviewPosts.reviewId, purgedReviews))
            .run();
          // 返信の記録は、レビューの実行ごとの記録を指す(再レビューを始めた返信)ので、それより先に消す。
          tx.delete(pullRequestReviewReplies)
            .where(inArray(pullRequestReviewReplies.reviewId, purgedReviews))
            .run();
          // スレッドの解決の記録も、判断した再レビューの記録を指すので、それより先に消す。前のレビューの ID は生の値なので、前のレビューを消しても、この行は残す。
          tx.delete(pullRequestReviewThreadResolves)
            .where(
              inArray(pullRequestReviewThreadResolves.reviewId, purgedReviews),
            )
            .run();
          // 指摘を渡す判断の記録は、レビューの実行を指すので、実行より先に消す。
          // ほかの項目の依頼の中身が持つ、指摘の出どころは、消えるレビューの実行を指す列だけを NULL にする。指摘の写しは、依頼に残る。
          const purgedRunIds = tx
            .select({ id: runs.id })
            .from(runs)
            .where(inArray(runs.workItemId, expiredIds));
          tx.delete(reviewHandoffs)
            .where(inArray(reviewHandoffs.runId, purgedRunIds))
            .run();
          // ほかの項目のレビューの実行が持つ、修正の後の再レビューの判断は、消える修正の実行を指す列だけを NULL にする。判断は残す。
          tx.update(reviewHandoffs)
            .set({ fixRereviewRunId: null })
            .where(inArray(reviewHandoffs.fixRereviewRunId, purgedRunIds))
            .run();
          tx.update(reviewFindingHandoffs)
            .set({ reviewRunId: null })
            .where(inArray(reviewFindingHandoffs.reviewRunId, purgedRunIds))
            .run();
          // レビューの実行ごとの記録は、実行を指すので、実行より先に消す。
          tx.delete(pullRequestReviews)
            .where(
              inArray(
                pullRequestReviews.runId,
                tx
                  .select({ id: runs.id })
                  .from(runs)
                  .where(inArray(runs.workItemId, expiredIds)),
              ),
            )
            .run();
          // 主のセッションのほかに持つセッションと、エージェントの起動の記録と、モデルを呼んだ記録と、PR 前のレビューと、その読み手とまとめ役の記録と、その指摘を直した記録と、後の修正で解けた指摘の記録と、ミューテーションテストの記録と、PR の本文の確かめの結果は、実行を指すので、実行より先に消す。
          tx.delete(runSessions)
            .where(inArray(runSessions.runId, purgedRunIds))
            .run();
          tx.delete(runLaunches)
            .where(inArray(runLaunches.runId, purgedRunIds))
            .run();
          tx.delete(runApiCalls)
            .where(inArray(runApiCalls.runId, purgedRunIds))
            .run();
          tx.delete(prePrLaterResolutions)
            .where(inArray(prePrLaterResolutions.runId, purgedRunIds))
            .run();
          tx.delete(prePrReviewFixes)
            .where(inArray(prePrReviewFixes.runId, purgedRunIds))
            .run();
          tx.delete(prePrReviewReaders)
            .where(inArray(prePrReviewReaders.runId, purgedRunIds))
            .run();
          tx.delete(prePrReviewCoordinations)
            .where(inArray(prePrReviewCoordinations.runId, purgedRunIds))
            .run();
          tx.delete(prePrReviews)
            .where(inArray(prePrReviews.runId, purgedRunIds))
            .run();
          tx.delete(runMutationTests)
            .where(inArray(runMutationTests.runId, purgedRunIds))
            .run();
          tx.delete(runRecordings)
            .where(inArray(runRecordings.runId, purgedRunIds))
            .run();
          tx.delete(prClaimChecks)
            .where(inArray(prClaimChecks.runId, purgedRunIds))
            .run();
          // 要件と設計のやり直しは、実行を指す(新しい実行と前の実行の両方)ので、実行より先に消す。要件と設計も、実行を指すので、同じ。
          tx.delete(designRedos)
            .where(inArray(designRedos.runId, purgedRunIds))
            .run();
          tx.delete(runDesignMockups)
            .where(inArray(runDesignMockups.runId, purgedRunIds))
            .run();
          tx.delete(runDesignRefutations)
            .where(inArray(runDesignRefutations.runId, purgedRunIds))
            .run();
          tx.delete(runDesigns)
            .where(inArray(runDesigns.runId, purgedRunIds))
            .run();
          tx.delete(requirementsRedos)
            .where(inArray(requirementsRedos.runId, purgedRunIds))
            .run();
          tx.delete(runRequirements)
            .where(inArray(runRequirements.runId, purgedRunIds))
            .run();
          tx.delete(runs).where(inArray(runs.workItemId, expiredIds)).run();
          // 改善の提案の元になった失敗の行は、作業項目を指すので、作業項目より先に消す。
          tx.delete(improvementProposals)
            .where(inArray(improvementProposals.workItemId, expiredIds))
            .run();
          // 改善案から足した作業項目の結びも、作業項目を指すので、先に消す。案は消さない。
          tx.delete(auditProposalWorkItems)
            .where(inArray(auditProposalWorkItems.workItemId, expiredIds))
            .run();
          // 監査の指摘が改善案に当たった記録も、作業項目を指すので、先に消す。案は消さない。
          tx.delete(auditProposalSightings)
            .where(inArray(auditProposalSightings.workItemId, expiredIds))
            .run();
          // 監査が見直す PR の記録も、作業項目を指すので、作業項目より先に消す。
          tx.delete(audits).where(inArray(audits.workItemId, expiredIds)).run();
          // Issue と PR の記録は、作業項目を指す。行は消さず、指す先だけを外す。作業項目を消した後も、その Issue と PR を二度と足さないため。
          tx.update(githubIssues)
            .set({ workItemId: null })
            .where(inArray(githubIssues.workItemId, expiredIds))
            .run();
          tx.update(githubPullRequests)
            .set({ workItemId: null })
            .where(inArray(githubPullRequests.workItemId, expiredIds))
            .run();
          // 不具合の項目が結んだ原因の項目も、作業項目を指す。行は残し、指す先だけを外す。消える項目を原因にしていた不具合の項目が、消えた ID を指したままにならないため。
          // 消える項目どうしで指していても、外してから消す。更新日時は変えない。掃除は、項目自身の値の変更ではないため。
          tx.update(workItems)
            .set({ causedByWorkItemId: null })
            .where(inArray(workItems.causedByWorkItemId, expiredIds))
            .run();
          return tx
            .delete(workItems)
            .where(inArray(workItems.id, expiredIds))
            .returning({ id: workItems.id })
            .all().length;
        },
        { behavior: "immediate" },
      );
    },

    move(id, afterId) {
      // 読んでから書くまでの間に、別の書き込みが入らないよう、1つのトランザクションにする。
      // drizzle の bun:sqlite のトランザクションは、async の関数を渡すと、待つ前にコミットされるので、同期で書く。
      // IMMEDIATE で始め、最初から書き込みの鍵を取る。DEFERRED だと、読んだ後に書こうとしたとき、
      // 外から同時に書かれていると、待たずに SQLITE_BUSY で失敗するため。
      return db.transaction(
        // 戻り値の型を書き、"moved" が string に広がらないようにする。
        (tx): MoveResult => {
          const rows = tx
            .select({
              id: workItems.id,
              position: workItems.position,
              deletedAt: workItems.deletedAt,
            })
            .from(workItems)
            .orderBy(asc(workItems.position), asc(workItems.id))
            .all();
          const plan = planMove(
            rows.map((row) => ({
              id: row.id,
              position: row.position,
              deleted: row.deletedAt !== null,
            })),
            id,
            afterId,
          );
          if (!plan.ok) return plan.reason;
          for (const change of plan.changes) {
            tx.update(workItems)
              .set({ position: change.position })
              .where(eq(workItems.id, change.id))
              .run();
          }
          return "moved";
        },
        { behavior: "immediate" },
      );
    },

    setStatus(id, from, to, change) {
      // 状態と履歴は、同じトランザクションで書く。履歴の欠けた移り変わりを残さないため。IMMEDIATE で始める理由は `move` と同じ。
      // 更新日時は変えない。状態は項目自身の値ではなく、ファクトリーの進み具合であるため。
      // 今の状態を条件に含め、読んでから書くまでの間に状態が変わっても、上書きしない。
      // 表にない組は、今の状態に関わらず、先に例外にする。
      assertTransition(id, from, to, change.reason);
      return db.transaction(
        (tx) => {
          if (lostCleanup(tx, change)) return false;
          const changed = tx
            .update(workItems)
            .set({ status: to, finishedAt: null })
            .where(and(eq(workItems.id, id), eq(workItems.status, from)))
            .returning({ id: workItems.id })
            .all();
          if (changed.length === 0) return false;
          // 着手待ちに戻したサブ項目は、変更を作り直す。着いた記録を残すと、捨てた変更を、ほかのサブ項目のレビューに見せるため。
          if (to === "todo") {
            tx.update(workItemSplitChildren)
              .set({ arrivedBaseSha: null, arrivedHeadSha: null })
              .where(eq(workItemSplitChildren.childId, id))
              .run();
          }
          recordStatusChange(tx, id, from, to, change);
          return true;
        },
        { behavior: "immediate" },
      );
    },

    finish(id, from, to, change) {
      // 書き方の理由は `setStatus` と同じ。
      assertTransition(id, from, to, change.reason);
      return db.transaction(
        (tx) => {
          if (lostCleanup(tx, change)) return false;
          const changed = tx
            .update(workItems)
            .set({ status: to, finishedAt: change.at })
            .where(and(eq(workItems.id, id), eq(workItems.status, from)))
            .returning({ id: workItems.id })
            .all();
          if (changed.length === 0) return false;
          recordStatusChange(tx, id, from, to, change);
          return true;
        },
        { behavior: "immediate" },
      );
    },

    startRevision({ requestId, run, change }) {
      // 依頼がまだ並んでいて、項目が確認待ちのときだけ、3つを書く。書き込みの鍵を先に取るので、確かめてから書くまでの間に、取り下げは入らない。
      // 実行を先に足してから、依頼が実行を指す(外部キーの確かめは、文の終わりで行う)。
      return db.transaction(
        (tx) => {
          const queued = tx
            .select({ id: changeRequests.id })
            .from(changeRequests)
            .where(
              and(
                eq(changeRequests.id, requestId),
                eq(changeRequests.workItemId, run.workItemId),
                isNull(changeRequests.runId),
                isNull(changeRequests.withdrawnAt),
              ),
            )
            .get();
          if (queued === undefined) return false;
          const moved = tx
            .update(workItems)
            .set({ status: "running", finishedAt: null })
            .where(
              and(
                eq(workItems.id, run.workItemId),
                eq(workItems.status, "in_review"),
              ),
            )
            .returning({ id: workItems.id })
            .all();
          if (moved.length === 0) return false;
          tx.insert(runs).values(newRunRow(run)).run();
          tx.update(changeRequests)
            .set({ runId: run.id })
            .where(eq(changeRequests.id, requestId))
            .run();
          recordStatusChange(
            tx,
            run.workItemId,
            "in_review",
            "running",
            change,
          );
          return true;
        },
        { behavior: "immediate" },
      );
    },

    parkForInput({ request, change }) {
      // 進行中の項目だけを入力待ちにし、実行の失敗と止まりの行と履歴を、同じトランザクションで書く。IMMEDIATE で始める理由は `move` と同じ。
      // 開いた止まりが項目にもう残っていれば、止まりの行を足すところで一意の制約に当たり、例外でトランザクション全体が戻る。
      return db.transaction(
        (tx) => {
          const moved = tx
            .update(workItems)
            .set({ status: "awaiting_input", finishedAt: null })
            .where(
              and(
                eq(workItems.id, request.workItemId),
                eq(workItems.status, "running"),
              ),
            )
            .returning({ id: workItems.id })
            .all();
          if (moved.length === 0) return false;
          recordStatusChange(
            tx,
            request.workItemId,
            "running",
            "awaiting_input",
            change,
          );
          tx.insert(inputRequests)
            .values({
              ...request,
              facts: stringifyFacts(request.facts),
            })
            .run();
          return true;
        },
        { behavior: "immediate" },
      );
    },

    startContinuation({ requestId, run, change }) {
      // 止まりが答え済みで開いていて、項目が入力待ちのときだけ書く。書き込みの鍵を先に取るので、確かめてから書くまでの間に、やり直しも中止も入らない。
      // 実行を先に足してから、止まりが実行を指す(外部キーの確かめは、文の終わりで行う)。
      return db.transaction(
        (tx) => {
          const answered = tx
            .select({ id: inputRequests.id })
            .from(inputRequests)
            .where(
              and(
                eq(inputRequests.id, requestId),
                eq(inputRequests.workItemId, run.workItemId),
                isNotNull(inputRequests.answeredAt),
                isNull(inputRequests.continuationRunId),
                isNull(inputRequests.closedAt),
              ),
            )
            .get();
          if (answered === undefined) return false;
          const moved = tx
            .update(workItems)
            .set({ status: "running", finishedAt: null })
            .where(
              and(
                eq(workItems.id, run.workItemId),
                eq(workItems.status, "awaiting_input"),
              ),
            )
            .returning({ id: workItems.id })
            .all();
          if (moved.length === 0) return false;
          tx.insert(runs).values(newRunRow(run)).run();
          tx.update(inputRequests)
            .set({ continuationRunId: run.id })
            .where(eq(inputRequests.id, requestId))
            .run();
          recordStatusChange(
            tx,
            run.workItemId,
            "awaiting_input",
            "running",
            change,
          );
          return true;
        },
        { behavior: "immediate" },
      );
    },

    approveSplit({ parentId, children, change }) {
      // 確かめと書き込みを、1つのトランザクションにする。IMMEDIATE で始める理由は `move` と同じ。
      // 状態を条件に含め、読んでから書くまでの間に、中止かほかの承認が入っても、上書きしない。
      assertTransition(parentId, "paused", "awaiting_children", change.reason);
      return db.transaction(
        (tx) => {
          const gated = tx
            .select({ runId: runs.id })
            .from(runs)
            .innerJoin(runDesigns, eq(runDesigns.runId, runs.id))
            .where(
              and(
                eq(runs.id, change.runId),
                eq(runs.workItemId, parentId),
                eq(runs.result, "paused"),
                eq(runs.pauseReason, "design_review"),
                isNull(runDesigns.approvedDigest),
              ),
            )
            .get();
          if (gated === undefined) return false;
          const split = tx
            .select({ parentId: workItemSplits.parentId })
            .from(workItemSplits)
            .where(eq(workItemSplits.parentId, parentId))
            .get();
          if (split !== undefined) return false;
          const changed = tx
            .update(workItems)
            .set({ status: "awaiting_children", finishedAt: null })
            .where(
              and(eq(workItems.id, parentId), eq(workItems.status, "paused")),
            )
            .returning({ id: workItems.id })
            .all();
          if (changed.length === 0) return false;
          recordStatusChange(
            tx,
            parentId,
            "paused",
            "awaiting_children",
            change,
          );
          tx.insert(workItemSplits)
            .values({
              parentId,
              runId: change.runId,
              approvedDigest: change.approval.digest,
              createdAt: change.at,
            })
            .run();
          for (const child of children) {
            insertWorkItem(tx, child.item);
            tx.insert(workItemSplitChildren)
              .values({
                childId: child.item.id,
                parentId,
                order: child.order,
                dependsOn: JSON.stringify(child.dependsOn),
                criteria: JSON.stringify(child.criteria),
              })
              .run();
          }
          return true;
        },
        { behavior: "immediate" },
      );
    },

    redoGate({ document, previousRunId, pauseReason, run, note, change }) {
      // 書き込みの鍵を先に取るので、確かめてから書くまでの間に、承認も中止も入らない。IMMEDIATE で始める理由は `move` と同じ。
      // 新しい実行を足してから、やり直しの行が実行を指す(外部キーの確かめは、文の終わりで行う)。
      return db.transaction(
        (tx) => {
          const item = tx
            .select({ status: workItems.status })
            .from(workItems)
            .where(eq(workItems.id, run.workItemId))
            .get();
          if (item?.status !== "paused") return false;
          const gate = tx
            .select({ id: runs.id })
            .from(runs)
            .where(
              and(
                eq(runs.id, previousRunId),
                eq(runs.workItemId, run.workItemId),
                eq(runs.result, "paused"),
                eq(runs.pauseReason, pauseReason),
                isNull(runs.resumeRequestedAt),
              ),
            )
            .get();
          if (gate === undefined) return false;
          // その文書の門で、人がもう承認した文書は、やり直させない。承認は、文書の行に、1回だけ書く。
          // 後の文書の門では、前の実行がその文書を持たないことがあり、承認してあるのが当たり前なので、見ない。
          const approved = byDocument(document, {
            requirements: () =>
              tx
                .select({ runId: runRequirements.runId })
                .from(runRequirements)
                .where(
                  and(
                    eq(runRequirements.runId, previousRunId),
                    isNotNull(runRequirements.approvedDigest),
                  ),
                )
                .get(),
            design: () =>
              tx
                .select({ runId: runDesigns.runId })
                .from(runDesigns)
                .where(
                  and(
                    eq(runDesigns.runId, previousRunId),
                    isNotNull(runDesigns.approvedDigest),
                  ),
                )
                .get(),
          });
          if (
            pauseReason === GATE_DOCUMENTS[document].reviewReason &&
            approved !== undefined
          ) {
            return false;
          }
          // 止めた時刻(`pausedAt`)は残す。中止と同じ。
          tx.update(runs)
            .set({
              result: "canceled",
              finishedAt: change.at,
              pauseReason: null,
            })
            .where(eq(runs.id, previousRunId))
            .run();
          tx.insert(runs)
            .values(gateRedoRunRow(document, run, change.at))
            .run();
          const redo = {
            runId: run.id,
            previousRunId,
            note,
            createdAt: change.at,
          };
          byDocument(document, {
            requirements: () => tx.insert(requirementsRedos).values(redo).run(),
            design: () => tx.insert(designRedos).values(redo).run(),
          });
          recordStatusChange(tx, run.workItemId, "paused", "paused", change);
          return true;
        },
        { behavior: "immediate" },
      );
    },

    lastStatusChange(id) {
      const row = db
        .select({
          from: workItemStatusChanges.fromStatus,
          to: workItemStatusChanges.toStatus,
          reason: workItemStatusChanges.reason,
          runId: workItemStatusChanges.runId,
        })
        .from(workItemStatusChanges)
        .where(eq(workItemStatusChanges.workItemId, id))
        .orderBy(desc(workItemStatusChanges.id))
        .limit(1)
        .get();
      if (row === undefined) return undefined;
      const { from, to, reason, runId } = row;
      // 状態と理由は、DB では検査しない文字列なので、読み戻すときに確かめる。
      if (
        !isWorkItemStatus(from) ||
        !isWorkItemStatus(to) ||
        !isStatusChangeReason(reason)
      ) {
        const invalid = [
          ...(isWorkItemStatus(from) ? [] : ["fromStatus"]),
          ...(isWorkItemStatus(to) ? [] : ["toStatus"]),
          ...(isStatusChangeReason(reason) ? [] : ["reason"]),
        ];
        throw new Error(
          `Invalid status change row of item ${id}: ${invalid.map((field) => `${field} invalid_value`).join(", ")}`,
        );
      }
      return { from, to, reason, runId };
    },

    listStartCandidates() {
      return db
        .select({
          id: workItems.id,
          position: workItems.position,
          kind: workItems.kind,
          status: workItems.status,
          productId: workItems.productId,
          repository: workItems.repository,
          source: workItems.source,
          pattern: workItems.pattern,
          patternChosenBy: workItems.patternChosenBy,
          patternJudgedAt: workItems.patternJudgedAt,
          updatedAt: workItems.updatedAt,
          startAfter: workItems.startAfter,
          splitChild: IS_SPLIT_CHILD,
        })
        .from(workItems)
        .where(ALIVE)
        .orderBy(asc(workItems.position), asc(workItems.id))
        .all()
        .map((row) => {
          const { kind, status, source, pattern, patternChosenBy } = row;
          const invalid = [
            ...(isWorkItemKind(kind) ? [] : ["kind"]),
            ...(isWorkItemStatus(status) ? [] : ["status"]),
            ...(isOneOf(WORK_ITEM_SOURCES, source) ? [] : ["source"]),
            ...(pattern === null || isFlowPattern(pattern) ? [] : ["pattern"]),
            ...(patternChosenBy === null || isPatternChooser(patternChosenBy)
              ? []
              : ["patternChosenBy"]),
          ];
          if (
            !isWorkItemKind(kind) ||
            !isWorkItemStatus(status) ||
            !isOneOf(WORK_ITEM_SOURCES, source) ||
            (pattern !== null && !isFlowPattern(pattern)) ||
            (patternChosenBy !== null && !isPatternChooser(patternChosenBy))
          ) {
            throw new Error(
              `Invalid work item row ${row.id}: ${invalid.map((field) => `${field} invalid_value`).join(", ")}`,
            );
          }
          return {
            id: row.id,
            position: row.position,
            kind,
            status,
            productId: row.productId,
            repository: row.repository,
            awaitsPatternJudgement: needsPatternJudgement({
              source,
              splitChild: row.splitChild,
              kind,
              status,
              pattern,
              patternChosenBy,
              patternJudgedAt: row.patternJudgedAt,
              updatedAt: row.updatedAt,
            }),
            startAfter: row.startAfter,
          };
        });
    },

    countByStatus(status, kinds) {
      return countOf(
        db
          .select({ n: count() })
          .from(workItems)
          .where(
            and(
              ALIVE,
              eq(workItems.status, status),
              kinds === undefined
                ? undefined
                : inArray(workItems.kind, [...kinds]),
            ),
          )
          .all(),
      );
    },

    countOpenPullRequests() {
      // 確認待ちの項目と、修正の実行が進行中か一時停止の項目。修正の実行の間も、PR は開いたままである。
      // 項目の状態と実行の結果は、同じトランザクションで移すので、動いている修正の実行は、進行中か一時停止の項目にしかない。
      const revising = db
        .select({ id: runs.id })
        .from(runs)
        .where(
          and(
            eq(runs.workItemId, workItems.id),
            isNotNull(runs.originRunId),
            inArray(runs.result, ["running", "paused"]),
          ),
        );
      return countOf(
        db
          .select({ n: count() })
          .from(workItems)
          .where(
            and(
              ALIVE,
              or(
                eq(workItems.status, "in_review"),
                and(
                  inArray(workItems.status, ["running", "paused"]),
                  exists(revising),
                ),
              ),
            ),
          )
          .all(),
      );
    },

    countUnfinishedBySource(source) {
      return countOf(
        db
          .select({ n: count() })
          .from(workItems)
          .where(and(ALIVE, UNFINISHED, eq(workItems.source, source)))
          .all(),
      );
    },
  };
}
