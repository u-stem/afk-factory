import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  max,
  or,
  type SQL,
  sql,
} from "drizzle-orm";

import type {
  AppendResult,
  ChangeRequestRepository,
  NewChangeRequest,
} from "@/server/application/ports/change-request-repository";
import {
  type ChangeRequest,
  type ChangeRequestEntry,
  type ChangeRequestEntryKind,
  type ChangeRequestReply,
  type ChangeRequestReplyKind,
  type CiEntryOrigin,
  CONFLICT_ENTRY_KINDS,
  conflictKindsReplacedBy,
  entryKindsAnswering,
  type EntryQuestion,
  FACTORY_ENTRY_KINDS,
  type FindingEntryOrigin,
  type GithubEntryOrigin,
  isChangeRequestEntryKind,
  isChangeRequestReplyKind,
  isCiEntryKind,
  isFindingEntryKind,
  isGithubEntryKind,
  type NewChangeRequestEntry,
} from "@/server/domain/change-request";
import type { CiFailureCause } from "@/server/domain/ci-repair";
import {
  isFindingDepth,
  isFindingLabel,
} from "@/server/domain/pull-request-review";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  changeRequestEntries,
  changeRequests,
  ciRepairs,
  reviewFindingHandoffs,
} from "@/server/infrastructure/db/schema";

const AUTO_CI: ChangeRequestEntryKind = "auto_ci";
const DECLINE: ChangeRequestReplyKind = "decline";
const BASE_COMBINATION: CiFailureCause = "base_combination";

// 実行を始めていなくて、取り下げてもいない依頼。
const QUEUED = [
  isNull(changeRequests.runId),
  isNull(changeRequests.withdrawnAt),
];

type RequestRow = typeof changeRequests.$inferSelect;

// 中身の行の、答えの3つの列を読み戻す。3つは、返すまで NULL で、返すときに揃って書く。
// 種別は DB では検査しない文字列なので、読み戻すときに確かめる。揃っていない行は、正しくない行として扱う。
function toReply(
  row: typeof changeRequestEntries.$inferSelect,
): ChangeRequestReply | null {
  const { replyKind, replyBody, repliedAt } = row;
  if (replyKind === null && replyBody === null && repliedAt === null) {
    return null;
  }
  if (replyKind === null || replyBody === null || repliedAt === null) {
    throw new Error(
      `Invalid change request entry row ${row.id}: reply incomplete`,
    );
  }
  if (!isChangeRequestReplyKind(replyKind)) {
    throw new Error(
      `Invalid change request entry row ${row.id}: replyKind invalid_value`,
    );
  }
  return { kind: replyKind, body: replyBody, repliedAt };
}

// 中身の行の、GitHub の列を読み戻す。GitHub のコメント(`isGithubEntryKind`)は、ID と整数の ID と書いた時刻を必ず持つ。
// GitHub のコメントでない種別(人が今頼んだ種別、ファクトリーが並べた種別、レビューの指摘)は、どの列も NULL である。種別と列が食い違う行は、正しくない行として扱う。
function toGithubOrigin(
  row: typeof changeRequestEntries.$inferSelect,
  kind: ChangeRequestEntryKind,
): GithubEntryOrigin | null {
  const { githubNodeId, githubDatabaseId, commentedAt } = row;
  if (!isGithubEntryKind(kind)) {
    if (githubNodeId !== null) {
      throw new Error(
        `Invalid change request entry row ${row.id}: github columns on a ${kind} entry`,
      );
    }
    return null;
  }
  if (
    githubNodeId === null ||
    githubDatabaseId === null ||
    commentedAt === null
  ) {
    throw new Error(
      `Invalid change request entry row ${row.id}: github columns incomplete`,
    );
  }
  return {
    nodeId: githubNodeId,
    databaseId: githubDatabaseId,
    threadNodeId: row.threadNodeId,
    path: row.path,
    line: row.line,
    originalLine: row.originalLine,
    startLine: row.startLine,
    diffHunk: row.diffHunk,
    commitOid: row.commitOid,
    outdated: row.outdated ?? false,
    inForeignThread: row.inForeignThread ?? false,
    commentedAt,
  };
}

// 問いに「はい」と答える種別の並びを、`in (...)` の中に入れる SQL にする。値は束縛して渡す。
function kindList(question: EntryQuestion): SQL {
  return sql.join(
    entryKindsAnswering(question).map((kind) => sql`${kind}`),
    sql`, `,
  );
}

type Transaction = Parameters<Parameters<AppDatabase["transaction"]>[0]>[0];

// 中身を、行に書く形にする。位置を持たない種別の列は NULL にする。
function toEntryRow(
  entry: NewChangeRequestEntry,
  changeRequestId: string,
  position: number,
) {
  const { github } = entry;
  return {
    id: entry.id,
    changeRequestId,
    position,
    kind: entry.kind,
    body: entry.body,
    githubNodeId: github?.nodeId ?? null,
    githubDatabaseId: github?.databaseId ?? null,
    threadNodeId: github?.threadNodeId ?? null,
    path: github?.path ?? null,
    line: github?.line ?? null,
    originalLine: github?.originalLine ?? null,
    startLine: github?.startLine ?? null,
    diffHunk: github?.diffHunk ?? null,
    commitOid: github?.commitOid ?? null,
    outdated: github?.outdated ?? null,
    inForeignThread: github?.inForeignThread ?? null,
    commentedAt: github?.commentedAt ?? null,
  };
}

/**
 * 並んでいる依頼を、中身と一緒に足す。実行を始めておらず、取り下げてもいない依頼として書く。
 *
 * @param tx 呼ぶ側のトランザクション。
 * @param request 足す依頼。中身は1件以上で、並び順は渡した順に 0 から振る。
 */
export function insertRequest(
  tx: Transaction,
  request: NewChangeRequest,
): void {
  const { entries, ...row } = request;
  tx.insert(changeRequests)
    .values({ ...row, runId: null, withdrawnAt: null })
    .run();
  tx.insert(changeRequestEntries)
    .values(
      entries.map((entry, position) => toEntryRow(entry, row.id, position)),
    )
    .run();
  insertFindingOrigins(tx, entries);
}

/**
 * レビューの指摘の中身の、出どころを書く。指摘でない中身は、何も書かない。
 *
 * 中身の行を書いた後に、同じトランザクションで呼ぶ。指摘の種別なのに出どころがない中身は、書いた側の誤りなので、例外にする。
 *
 * @param tx 呼ぶ側のトランザクション。
 * @param entries 書いた中身。
 */
function insertFindingOrigins(
  tx: Transaction,
  entries: readonly NewChangeRequestEntry[],
): void {
  const rows = entries.flatMap((entry) => {
    if (!isFindingEntryKind(entry.kind)) return [];
    const { finding } = entry;
    if (finding == null) {
      throw new Error(
        `Change request entry ${entry.id} is a review finding without its origin`,
      );
    }
    return [
      {
        entryId: entry.id,
        reviewRunId: finding.reviewRunId,
        findingIndex: finding.index,
        reviewedHeadSha: finding.reviewedHeadSha,
        label: finding.label,
        depth: finding.depth,
        path: finding.path,
        line: finding.line,
        title: finding.title,
      },
    ];
  });
  if (rows.length === 0) return;
  tx.insert(reviewFindingHandoffs).values(rows).run();
}

/**
 * 依頼の末尾に、中身を足す。並び順は、今の最後の次から、渡した順に振る。
 *
 * 依頼が並んでいることの確かめは、呼ぶ側がトランザクションの中で済ませる。
 *
 * @param tx 呼ぶ側のトランザクション。
 * @param requestId 足し先の依頼の ID。
 * @param entries 足す中身。1件以上。
 */
export function appendEntries(
  tx: Transaction,
  requestId: string,
  entries: readonly NewChangeRequestEntry[],
): void {
  // 並び順は、今ある最後の次から振る。並んでいる依頼の指摘を差し替える(`removeEntries`)と、並び順に切れ目ができるので、数ではなく最大から決める。
  const first =
    (tx
      .select({ last: max(changeRequestEntries.position) })
      .from(changeRequestEntries)
      .where(eq(changeRequestEntries.changeRequestId, requestId))
      .get()?.last ?? -1) + 1;
  tx.insert(changeRequestEntries)
    .values(
      entries.map((entry, index) =>
        toEntryRow(entry, requestId, first + index),
      ),
    )
    .run();
  insertFindingOrigins(tx, entries);
}

/**
 * 並んでいる依頼にある、レビューの指摘の中身のうち、同じ版(`reviewedHeadSha`)のレビューが書いたものの ID を返す。
 *
 * 同じ版を、やり直したレビューが、同じ指摘をまた渡すとき、古い指摘を差し替えるのに使う。
 *
 * @param tx 呼ぶ側のトランザクション。
 * @param requestId 並んでいる依頼の ID。
 * @param reviewedHeadSha レビューした PR の先頭のコミット。
 */
export function queuedFindingEntryIds(
  tx: Transaction,
  requestId: string,
  reviewedHeadSha: string,
): string[] {
  return tx
    .select({ id: reviewFindingHandoffs.entryId })
    .from(reviewFindingHandoffs)
    .innerJoin(
      changeRequestEntries,
      eq(changeRequestEntries.id, reviewFindingHandoffs.entryId),
    )
    .where(
      and(
        eq(changeRequestEntries.changeRequestId, requestId),
        eq(reviewFindingHandoffs.reviewedHeadSha, reviewedHeadSha),
      ),
    )
    .all()
    .map((row) => row.id);
}

/**
 * 依頼の中身の、ID と種別を返す。指摘を並んでいる依頼にどう置くかを決めるのに使う。
 *
 * 種別は、DB では検査しない文字列のまま返す。知らない値をどう扱うかは、呼ぶ側が決める。
 *
 * @param tx 呼ぶ側のトランザクション。
 * @param requestId 依頼の ID。
 */
export function entryKindsOf(
  tx: Transaction,
  requestId: string,
): { id: string; kind: string }[] {
  return tx
    .select({ id: changeRequestEntries.id, kind: changeRequestEntries.kind })
    .from(changeRequestEntries)
    .where(eq(changeRequestEntries.changeRequestId, requestId))
    .all();
}

/**
 * 並んでいる依頼の中身を、出どころの行と一緒に消す。指摘の中身の差し替えに使う。
 *
 * 実行を始めた依頼の中身は、消さない。呼ぶ側が、並んでいる依頼の中身だけを渡す。
 * 出どころの行は、中身を指すので、先に消す。
 *
 * @param tx 呼ぶ側のトランザクション。
 * @param entryIds 消す中身の ID。
 */
export function removeEntries(
  tx: Transaction,
  entryIds: readonly string[],
): void {
  if (entryIds.length === 0) return;
  tx.delete(reviewFindingHandoffs)
    .where(inArray(reviewFindingHandoffs.entryId, [...entryIds]))
    .run();
  tx.delete(changeRequestEntries)
    .where(inArray(changeRequestEntries.id, [...entryIds]))
    .run();
}

// 中身の ID から、レビューの指摘の出どころの行を引く。1回の問い合わせで、中身のすべてを読む。
// 1回に渡す ID の数は、SQLite の変数の上限に収める。
const FINDING_CHUNK = 500;

function findingOrigins(
  db: AppDatabase,
  entryIds: readonly string[],
): Map<string, typeof reviewFindingHandoffs.$inferSelect> {
  const found = new Map<string, typeof reviewFindingHandoffs.$inferSelect>();
  for (let start = 0; start < entryIds.length; start += FINDING_CHUNK) {
    const rows = db
      .select()
      .from(reviewFindingHandoffs)
      .where(
        inArray(
          reviewFindingHandoffs.entryId,
          entryIds.slice(start, start + FINDING_CHUNK),
        ),
      )
      .all();
    for (const row of rows) found.set(row.entryId, row);
  }
  return found;
}

// 中身の指摘の出どころを読み戻す。レビューの指摘(`isFindingEntryKind`)は、行を必ず持つ。ほかの種別が行を持つ行は、正しくない行として扱う。
function toFindingOrigin(
  entryId: string,
  kind: ChangeRequestEntryKind,
  row: typeof reviewFindingHandoffs.$inferSelect | undefined,
): FindingEntryOrigin | null {
  if (!isFindingEntryKind(kind)) {
    if (row !== undefined) {
      throw new Error(
        `Invalid change request entry row ${entryId}: finding origin on a ${kind} entry`,
      );
    }
    return null;
  }
  if (row === undefined) {
    throw new Error(
      `Invalid change request entry row ${entryId}: finding origin missing`,
    );
  }
  if (!isFindingLabel(row.label)) {
    throw new Error(
      `Invalid change request entry row ${entryId}: label invalid_value`,
    );
  }
  if (row.depth !== null && !isFindingDepth(row.depth)) {
    throw new Error(
      `Invalid change request entry row ${entryId}: depth invalid_value`,
    );
  }
  return {
    reviewRunId: row.reviewRunId,
    index: row.findingIndex,
    reviewedHeadSha: row.reviewedHeadSha,
    label: row.label,
    depth: row.depth,
    path: row.path,
    line: row.line,
    title: row.title,
  };
}

// 落ちた CI の修正の依頼の ID から、落ちた先頭のコミットと、原因が取り込み先との組み合わせかを引く。CI の失敗の記録が、依頼を指す。
function failedHeadsOf(
  db: AppDatabase,
  requestIds: readonly string[],
): ReadonlyMap<string, CiEntryOrigin> {
  if (requestIds.length === 0) return new Map();
  return new Map(
    db
      .select({
        requestId: changeRequests.id,
        headSha: ciRepairs.headSha,
        cause: ciRepairs.cause,
      })
      .from(ciRepairs)
      .innerJoin(
        changeRequests,
        eq(changeRequests.id, ciRepairs.changeRequestId),
      )
      .where(inArray(changeRequests.id, [...requestIds]))
      .all()
      .map(({ requestId, headSha, cause }) => [
        requestId,
        { headSha, baseCombination: cause === BASE_COMBINATION },
      ]),
  );
}

// 依頼の行に、中身を並び順に付ける。種別は DB では検査しない文字列なので、読み戻すときに確かめる。
// 中身は、依頼の数にかかわらず、1回の問い合わせで読む。
function toChangeRequests(
  db: AppDatabase,
  rows: readonly RequestRow[],
): ChangeRequest[] {
  // 空の `IN ()` は書けないので、読まずに返す。
  if (rows.length === 0) return [];
  const entryRows = db
    .select()
    .from(changeRequestEntries)
    .where(
      inArray(
        changeRequestEntries.changeRequestId,
        rows.map((row) => row.id),
      ),
    )
    .orderBy(asc(changeRequestEntries.position), asc(changeRequestEntries.id))
    .all();
  const findings = findingOrigins(
    db,
    entryRows.map((entry) => entry.id),
  );
  const failedHeads = failedHeadsOf(
    db,
    entryRows.flatMap(({ kind, changeRequestId }) =>
      kind === AUTO_CI ? [changeRequestId] : [],
    ),
  );
  const byRequest = new Map<string, ChangeRequestEntry[]>();
  for (const entry of entryRows) {
    const { kind } = entry;
    if (!isChangeRequestEntryKind(kind)) {
      throw new Error(
        `Invalid change request entry row ${entry.id}: kind invalid_value`,
      );
    }
    const entries = byRequest.get(entry.changeRequestId) ?? [];
    const finding = toFindingOrigin(entry.id, kind, findings.get(entry.id));
    entries.push({
      id: entry.id,
      kind,
      body: entry.body,
      github: toGithubOrigin(entry, kind),
      // レビューの指摘だけが持つ。ほかの種別は、項目ごと持たない。
      ...(finding === null ? {} : { finding }),
      // 落ちた CI の修正だけが持つ。
      ...(isCiEntryKind(kind)
        ? { ci: failedHeads.get(entry.changeRequestId) ?? null }
        : {}),
      reply: toReply(entry),
    });
    byRequest.set(entry.changeRequestId, entries);
  }
  return rows.map((row) => {
    const entries = byRequest.get(row.id);
    if (entries === undefined) {
      throw new Error(`Invalid change request row ${row.id}: entries missing`);
    }
    return { ...row, entries };
  });
}

/**
 * SQLite に保存する `ChangeRequestRepository` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 修正依頼の保存先。
 */
export function createSqliteChangeRequestRepository(
  db: AppDatabase,
): ChangeRequestRepository {
  return {
    add(request) {
      if (request.entries.length === 0) {
        throw new Error(
          `Change request ${request.id} has no entries; a request needs at least one`,
        );
      }
      db.transaction((tx) => insertRequest(tx, request), {
        behavior: "immediate",
      });
    },

    appendToQueued(workItemId, entries, maxEntries) {
      if (entries.length === 0) return "none";
      // 並んでいることの確かめと書き込みは、1つのトランザクションにする。実行を始めた依頼には、足さない。
      return db.transaction(
        (tx): AppendResult => {
          const queued = tx
            .select({ id: changeRequests.id })
            .from(changeRequests)
            .where(and(eq(changeRequests.workItemId, workItemId), ...QUEUED))
            .get();
          if (queued === undefined) return "none";
          const existing = tx
            .select({ total: count() })
            .from(changeRequestEntries)
            .where(eq(changeRequestEntries.changeRequestId, queued.id))
            .all()
            .reduce((sum, row) => sum + row.total, 0);
          if (existing + entries.length > maxEntries) return "full";
          appendEntries(tx, queued.id, entries);
          return "appended";
        },
        { behavior: "immediate" },
      );
    },

    recordReplies(replies, at) {
      db.transaction(
        (tx) => {
          for (const reply of replies) {
            tx.update(changeRequestEntries)
              .set({
                replyKind: reply.kind,
                replyBody: reply.body,
                repliedAt: at,
              })
              .where(eq(changeRequestEntries.id, reply.entryId))
              .run();
          }
        },
        { behavior: "immediate" },
      );
    },

    clearReplies(entryIds) {
      db.update(changeRequestEntries)
        .set({ replyKind: null, replyBody: null, repliedAt: null })
        .where(inArray(changeRequestEntries.id, [...entryIds]))
        .run();
    },

    findQueued(workItemId) {
      const row = db
        .select()
        .from(changeRequests)
        .where(and(eq(changeRequests.workItemId, workItemId), ...QUEUED))
        .get();
      return row === undefined ? undefined : toChangeRequests(db, [row])[0];
    },

    findByRunId(runId) {
      const row = db
        .select()
        .from(changeRequests)
        .where(eq(changeRequests.runId, runId))
        .get();
      return row === undefined ? undefined : toChangeRequests(db, [row])[0];
    },

    listQueued() {
      return toChangeRequests(
        db,
        db
          .select()
          .from(changeRequests)
          .where(and(...QUEUED))
          .orderBy(asc(changeRequests.requestedAt), asc(changeRequests.id))
          .all(),
      );
    },

    listStartedByWorkItem(workItemId) {
      return toChangeRequests(
        db,
        db
          .select()
          .from(changeRequests)
          .where(
            and(
              eq(changeRequests.workItemId, workItemId),
              isNotNull(changeRequests.runId),
            ),
          )
          .orderBy(desc(changeRequests.requestedAt), desc(changeRequests.id))
          .all(),
      );
    },

    listMarksByPullRequest(workItemId, originRunId) {
      return db
        .select({
          id: changeRequests.id,
          runId: changeRequests.runId,
          withdrawnAt: changeRequests.withdrawnAt,
          // 中身の本文は読まない。種別を持つ中身があるかだけを、1つの文で決める。
          // drizzle は、1つの表だけを読む文では、列の表の名前を省く。相関する副問い合わせは、表の名前を書く。
          // 種別の並びは、問い(`ENTRY_QUESTIONS`)から導き、値は束縛して渡す。
          hasHumanEntry: sql<number>`exists (select 1 from change_request_entries as e where e.change_request_id = change_requests.id and e.kind in (${kindList(
            "resetsAutomatedStreak",
          )}))`,
          // GitHub のコメントだけの実行の連なりに数える中身を、1件でも持つ依頼。レビューの指摘だけの依頼は、持たない。
          countsTowardStreak: sql<number>`exists (select 1 from change_request_entries as e where e.change_request_id = change_requests.id and e.kind in (${kindList(
            "countsTowardAutomatedStreak",
          )}))`,
          hasCiEntry: sql<number>`exists (select 1 from change_request_entries as e where e.change_request_id = change_requests.id and e.kind = ${AUTO_CI})`,
          // 落ちた CI の修正だけの依頼は、見送っても当たらない(`isAutoCiOnly` と同じ分け方)。
          ciFixDeclined: sql<number>`(exists (select 1 from change_request_entries as e where e.change_request_id = change_requests.id and e.kind = ${AUTO_CI} and e.reply_kind = ${DECLINE}) and exists (select 1 from change_request_entries as e where e.change_request_id = change_requests.id and e.kind <> ${AUTO_CI}))`,
          // 持ち越しが飛ばす種別(`isSkippedForCarryOver`)以外の中身を、1件も持たない依頼。中身のない依頼は、書けないので、いない。
          skippedForCarryOver: sql<number>`not exists (select 1 from change_request_entries as e where e.change_request_id = change_requests.id and e.kind not in (${kindList(
            "isSkippedForCarryOver",
          )}))`,
        })
        .from(changeRequests)
        .where(
          and(
            eq(changeRequests.workItemId, workItemId),
            eq(changeRequests.originRunId, originRunId),
          ),
        )
        .orderBy(desc(changeRequests.requestedAt), desc(changeRequests.id))
        .all()
        .map((row) => ({
          id: row.id,
          runId: row.runId,
          withdrawn: row.withdrawnAt !== null,
          hasHumanEntry: row.hasHumanEntry === 1,
          countsTowardStreak: row.countsTowardStreak === 1,
          hasCiEntry: row.hasCiEntry === 1,
          ciFixDeclined: row.ciFixDeclined === 1,
          skippedForCarryOver: row.skippedForCarryOver === 1,
        }));
    },

    lastAutomaticAttempt(originRunId) {
      // 中身の本文は読まない。種別を持つ中身があるかだけを、相関する副問い合わせで決める。値は束縛して渡す。
      const hasKind = (kinds: readonly string[]) => {
        const list = sql.join(
          kinds.map((kind) => sql`${kind}`),
          sql`, `,
        );
        return sql`exists (select 1 from change_request_entries as e where e.change_request_id = change_requests.id and e.kind in (${list}))`;
      };
      const row = db
        .select({
          runId: changeRequests.runId,
          requestedAt: changeRequests.requestedAt,
        })
        .from(changeRequests)
        .where(
          and(
            eq(changeRequests.originRunId, originRunId),
            or(
              // 実行を始めた依頼のうち、ファクトリーが並べた中身を持つもの。取り下げた後のものも含む。
              and(
                isNotNull(changeRequests.runId),
                hasKind(FACTORY_ENTRY_KINDS),
              ),
              // 実行を始める前に、人が取り下げた依頼のうち、衝突の解消を頼んだもの。人が足した中身の有無によらない。取り下げは、頼まないという意思である。
              and(
                isNull(changeRequests.runId),
                isNotNull(changeRequests.withdrawnAt),
                hasKind(CONFLICT_ENTRY_KINDS),
              ),
            ),
          ),
        )
        .orderBy(desc(changeRequests.requestedAt), desc(changeRequests.id))
        .get();
      return row;
    },

    convertQueuedAutoEntries(workItemId, entry, carried) {
      // 替えることと、先頭に足すことは、1つのトランザクションで行う。値は束縛して渡す。
      return db.transaction(
        (tx) => {
          const queued = tx
            .select({ id: changeRequests.id })
            .from(changeRequests)
            .where(and(eq(changeRequests.workItemId, workItemId), ...QUEUED))
            .get();
          if (queued === undefined) return false;
          const converted =
            tx
              .update(changeRequestEntries)
              .set({ kind: entry.kind, body: entry.body })
              .where(
                and(
                  inArray(changeRequestEntries.kind, [
                    ...conflictKindsReplacedBy(entry.kind),
                  ]),
                  eq(changeRequestEntries.changeRequestId, queued.id),
                ),
              )
              .returning({ id: changeRequestEntries.id })
              .all().length > 0;
          if (!converted || carried.length === 0) return converted;
          // 今ある中身の並び順を、持ち越した数だけ後ろにずらし、空いた先頭に持ち越した中身を入れる。
          tx.update(changeRequestEntries)
            .set({
              position: sql`${changeRequestEntries.position} + ${carried.length}`,
            })
            .where(eq(changeRequestEntries.changeRequestId, queued.id))
            .run();
          tx.insert(changeRequestEntries)
            .values(
              carried.map((carriedEntry, position) =>
                toEntryRow(carriedEntry, queued.id, position),
              ),
            )
            .run();
          insertFindingOrigins(tx, carried);
          return true;
        },
        { behavior: "immediate" },
      );
    },

    withdrawQueued(workItemId, at) {
      return (
        db
          .update(changeRequests)
          .set({ withdrawnAt: at })
          .where(and(eq(changeRequests.workItemId, workItemId), ...QUEUED))
          .returning({ id: changeRequests.id })
          .all().length > 0
      );
    },
  };
}
