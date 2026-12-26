import {
  and,
  desc,
  eq,
  exists,
  gt,
  inArray,
  isNotNull,
  isNull,
  not,
  notInArray,
  or,
} from "drizzle-orm";

import type {
  AcknowledgeOutcome,
  IssueIntakeStore,
  IssueRecord,
  PendingNotice,
  UnstartedIssueItem,
} from "@/server/application/ports/issue-intake-store";
import { latestChangeAt } from "@/server/domain/issue-change";
import {
  isIssueDeclineReason,
  isIssueDisposition,
  type IssueDisposition,
} from "@/server/domain/issue-intake";
import { ISSUE_CHANGES_IGNORED_STATUSES } from "@/server/domain/work-item";
import type { StatusChangeReason } from "@/server/domain/work-item-status";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  githubIssueNotices,
  githubIssues,
  products,
  repositories,
  runs,
  workItems,
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";
import { insertWorkItem } from "@/server/infrastructure/db/sqlite-work-item-repository";

// 記録に書く扱い。値は domain が決める。
const ADDED: IssueDisposition = "added";
const DECLINED: IssueDisposition = "declined";

// Issue が閉じられたための中止の、履歴の理由。値は domain が決める(`StatusChangeReason`)。
const ISSUE_CLOSED: StatusChangeReason = "issue_closed";

// 1回の問い合わせに渡す ID の数。SQLite の変数の上限に、余裕を持って収める。
const FIND_CHUNK = 500;

type Row = typeof githubIssues.$inferSelect;

function invalid(row: Row, field: string): never {
  throw new Error(
    `Invalid github issue row ${row.githubNodeId}: ${field} invalid_value`,
  );
}

// 読み戻した行の、扱いと理由が正しいかを確かめる。CHECK 制約を付けない代わりの、読み戻しの確かめ。
// 断った行は、理由を持つ。
function toRecord(row: Row): IssueRecord {
  const { disposition, declineReason, labeledAt, workItemId } = row;
  if (!isIssueDisposition(disposition)) return invalid(row, "disposition");
  if (declineReason === null) {
    if (disposition === DECLINED) return invalid(row, "declineReason");
    return { disposition, declineReason, labeledAt, workItemId };
  }
  if (!isIssueDeclineReason(declineReason)) {
    return invalid(row, "declineReason");
  }
  return { disposition, declineReason, labeledAt, workItemId };
}

/**
 * SQLite に保存する `IssueIntakeStore` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @param report 読み戻せない行を知らせる先。同じ行は、直るまで1回だけ知らせる。
 * @returns Issue の扱いの保存先。
 */
export function createSqliteIssueIntakeStore(
  db: AppDatabase,
  report: (message: string) => void,
): IssueIntakeStore {
  // 知らせた、読み戻せない行(Issue の ID)。回ごとに同じ行を知らせないため。直った行は忘れる。
  const reported = new Set<string>();
  // Issue のリポジトリが、今も、生きているプロダクトに登録されているか。GitHub の ID で見分ける。
  // 外したリポジトリと、消したプロダクトの Issue には、知らせも中止もしない。ID を持たない登録の行は、見分けられないので、合わない。
  const registered = () =>
    exists(
      db
        .select({ id: repositories.id })
        .from(repositories)
        .innerJoin(products, eq(products.id, repositories.productId))
        .where(
          and(
            eq(repositories.githubId, githubIssues.repositoryGithubId),
            isNull(products.deletedAt),
          ),
        ),
    );

  // 足したことの知らせを、書き終えたと記録する。書いたときも、書かないと決めたときも、同じである。
  const settleAdded = (issueId: string, at: Date) => {
    db.update(githubIssues)
      .set({ addedNoticeAt: at })
      .where(
        and(
          eq(githubIssues.githubNodeId, issueId),
          eq(githubIssues.disposition, ADDED),
          isNull(githubIssues.addedNoticeAt),
        ),
      )
      .run();
  };

  return {
    findRecords(ids) {
      const records = new Map<string, IssueRecord>();
      for (let start = 0; start < ids.length; start += FIND_CHUNK) {
        const rows = db
          .select()
          .from(githubIssues)
          .where(
            inArray(
              githubIssues.githubNodeId,
              ids.slice(start, start + FIND_CHUNK),
            ),
          )
          .all();
        for (const row of rows) records.set(row.githubNodeId, toRecord(row));
      }
      return records;
    },

    findByWorkItem(workItemId) {
      const row = db
        .select({
          id: githubIssues.githubNodeId,
          repository: githubIssues.repositoryFullName,
          repositoryId: githubIssues.repositoryGithubId,
          number: githubIssues.number,
          url: githubIssues.url,
        })
        .from(githubIssues)
        .where(eq(githubIssues.workItemId, workItemId))
        .get();
      return row;
    },

    recordDeclined(issue, decision) {
      const values = {
        repositoryFullName: issue.repository,
        repositoryGithubId: issue.repositoryId,
        number: issue.number,
        url: issue.url,
        disposition: DECLINED,
        declineReason: decision.reason,
        labeledAt: decision.labeledAt,
        workItemId: null,
        decidedAt: decision.at,
        declineNoticeDue: decision.notice,
      };
      // 作業項目にした記録は、書き換えない。書き換えるのは、断った記録だけである。
      db.insert(githubIssues)
        .values({ githubNodeId: issue.id, ...values })
        .onConflictDoUpdate({
          target: githubIssues.githubNodeId,
          set: values,
          setWhere: eq(githubIssues.disposition, DECLINED),
        })
        .run();
    },

    listPendingNotices() {
      const added = db
        .select({
          issueId: githubIssues.githubNodeId,
          repository: githubIssues.repositoryFullName,
          number: githubIssues.number,
          workItemId: workItems.id,
          workItemNumber: workItems.number,
          decidedAt: githubIssues.decidedAt,
        })
        .from(githubIssues)
        .innerJoin(workItems, eq(workItems.id, githubIssues.workItemId))
        .where(
          and(
            eq(githubIssues.disposition, ADDED),
            isNull(githubIssues.addedNoticeAt),
            isNull(workItems.deletedAt),
            registered(),
          ),
        )
        .all()
        .map((row) => ({
          decidedAt: row.decidedAt,
          notice: { kind: "added", ...row } satisfies PendingNotice,
        }));
      // 断った Issue のうち、知らせる理由で、その理由をまだ知らせていないもの。
      // 理由を読み戻せない行は、飛ばして知らせる。1行のために、ほかの知らせを止めない。
      const broken = new Set<string>();
      const declined = db
        .select({
          issueId: githubIssues.githubNodeId,
          repository: githubIssues.repositoryFullName,
          number: githubIssues.number,
          reason: githubIssues.declineReason,
          decidedAt: githubIssues.decidedAt,
        })
        .from(githubIssues)
        .where(
          and(
            eq(githubIssues.disposition, DECLINED),
            eq(githubIssues.declineNoticeDue, true),
            registered(),
            not(
              exists(
                db
                  .select({ id: githubIssueNotices.githubNodeId })
                  .from(githubIssueNotices)
                  .where(
                    and(
                      eq(
                        githubIssueNotices.githubNodeId,
                        githubIssues.githubNodeId,
                      ),
                      eq(githubIssueNotices.reason, githubIssues.declineReason),
                    ),
                  ),
              ),
            ),
          ),
        )
        .all()
        .flatMap((row) => {
          const { reason } = row;
          if (reason === null || !isIssueDeclineReason(reason)) {
            broken.add(row.issueId);
            if (!reported.has(row.issueId)) {
              reported.add(row.issueId);
              report(
                `Invalid github issue row ${row.issueId}: declineReason invalid_value`,
              );
            }
            return [];
          }
          return [
            {
              decidedAt: row.decidedAt,
              notice: {
                kind: "declined",
                ...row,
                reason,
              } satisfies PendingNotice,
            },
          ];
        });
      for (const id of reported) {
        if (!broken.has(id)) reported.delete(id);
      }
      // 決めた時刻の古い順に並べる。同じ時刻なら、Issue の ID の順にする。
      return [...added, ...declined]
        .sort(
          (a, b) =>
            a.decidedAt.getTime() - b.decidedAt.getTime() ||
            a.notice.issueId.localeCompare(b.notice.issueId),
        )
        .map(({ notice }) => notice);
    },

    markNoticed(notice, at) {
      if (notice.kind === "added") {
        settleAdded(notice.issueId, at);
        return;
      }
      // 書いている間に、別の理由で断り直されていたら、記録しない。その理由は、まだ知らせていない。
      db.transaction(
        (tx) => {
          const current = tx
            .select({ reason: githubIssues.declineReason })
            .from(githubIssues)
            .where(
              and(
                eq(githubIssues.githubNodeId, notice.issueId),
                eq(githubIssues.disposition, DECLINED),
              ),
            )
            .get();
          if (current?.reason !== notice.reason) return;
          tx.insert(githubIssueNotices)
            .values({
              githubNodeId: notice.issueId,
              reason: notice.reason,
              noticedAt: at,
            })
            .onConflictDoNothing()
            .run();
        },
        { behavior: "immediate" },
      );
    },

    markSkipped(notice, at) {
      if (notice.kind === "added") {
        // 足したことの知らせは、書き終えたときと同じに、時刻を書く。書かない知らせは、その知らせが1回きりだから。
        settleAdded(notice.issueId, at);
        return;
      }
      // 断った理由の知らせは、記録を書かず、知らせる印だけを下ろす。理由は、知らせ終えていない。
      // 書いている間に別の理由で断り直されていたら、その理由の印は、下ろさない。
      db.update(githubIssues)
        .set({ declineNoticeDue: false })
        .where(
          and(
            eq(githubIssues.githubNodeId, notice.issueId),
            eq(githubIssues.disposition, DECLINED),
            eq(githubIssues.declineReason, notice.reason),
          ),
        )
        .run();
    },

    listUnstartedItems() {
      // 状態ごとに引き、状態の値をそのまま付ける。決まった2つの値だけを、型のまま持つため。
      const unstarted = (status: UnstartedIssueItem["status"]) =>
        db
          .select({
            issueId: githubIssues.githubNodeId,
            repository: githubIssues.repositoryFullName,
            number: githubIssues.number,
            workItemId: workItems.id,
            position: workItems.position,
          })
          .from(githubIssues)
          .innerJoin(workItems, eq(workItems.id, githubIssues.workItemId))
          .where(
            and(
              eq(githubIssues.disposition, ADDED),
              isNull(workItems.deletedAt),
              eq(workItems.status, status),
              registered(),
              not(
                exists(
                  db
                    .select({ id: runs.id })
                    .from(runs)
                    .where(eq(runs.workItemId, workItems.id)),
                ),
              ),
              not(
                exists(
                  db
                    .select({ id: workItemStatusChanges.id })
                    .from(workItemStatusChanges)
                    .where(
                      and(
                        eq(workItemStatusChanges.workItemId, workItems.id),
                        eq(workItemStatusChanges.reason, ISSUE_CLOSED),
                      ),
                    ),
                ),
              ),
            ),
          )
          .all()
          .map(({ position, ...row }) => ({
            position,
            item: { ...row, status } satisfies UnstartedIssueItem,
          }));
      // 作業項目の並び順に返す。並び順が同じなら、作業項目の ID の順にする。
      return [...unstarted("todo"), ...unstarted("on_hold")]
        .sort(
          (a, b) =>
            a.position - b.position ||
            a.item.workItemId.localeCompare(b.item.workItemId),
        )
        .map(({ item }) => item);
    },

    wasCanceledForClosedIssue(workItemId) {
      const last = db
        .select({ reason: workItemStatusChanges.reason })
        .from(workItemStatusChanges)
        .where(
          and(
            eq(workItemStatusChanges.workItemId, workItemId),
            eq(workItemStatusChanges.toStatus, "canceled"),
          ),
        )
        .orderBy(desc(workItemStatusChanges.id))
        .limit(1)
        .get();
      return last?.reason === ISSUE_CLOSED;
    },

    listChangeWatchItems() {
      return db
        .select({
          issueId: githubIssues.githubNodeId,
          repository: githubIssues.repositoryFullName,
          number: githubIssues.number,
          workItemId: workItems.id,
          seenAt: githubIssues.changesSeenAt,
          decidedAt: githubIssues.decidedAt,
        })
        .from(githubIssues)
        .innerJoin(workItems, eq(workItems.id, githubIssues.workItemId))
        .where(
          and(
            eq(githubIssues.disposition, ADDED),
            isNull(workItems.deletedAt),
            notInArray(workItems.status, [...ISSUE_CHANGES_IGNORED_STATUSES]),
            registered(),
          ),
        )
        .orderBy(workItems.id)
        .all()
        .map(({ seenAt, decidedAt, ...row }) => ({
          ...row,
          since: seenAt ?? decidedAt,
        }));
    },

    recordChanges(workItemId, changes) {
      db.update(githubIssues)
        .set({
          bodyEditedAt: changes.bodyEditedAt,
          newCommentCount: changes.newComments,
          latestCommentAt: changes.latestCommentAt,
        })
        .where(
          and(
            eq(githubIssues.workItemId, workItemId),
            eq(githubIssues.disposition, ADDED),
          ),
        )
        .run();
    },

    findChanges(workItemId) {
      const row = db
        .select({
          bodyEditedAt: githubIssues.bodyEditedAt,
          newComments: githubIssues.newCommentCount,
          latestCommentAt: githubIssues.latestCommentAt,
        })
        .from(githubIssues)
        .where(
          and(
            eq(githubIssues.workItemId, workItemId),
            eq(githubIssues.disposition, ADDED),
          ),
        )
        .get();
      if (row === undefined) return null;
      return row.bodyEditedAt === null && row.newComments === 0 ? null : row;
    },

    listChanges() {
      return new Map(
        db
          .select({
            workItemId: workItems.id,
            bodyEditedAt: githubIssues.bodyEditedAt,
            newComments: githubIssues.newCommentCount,
            latestCommentAt: githubIssues.latestCommentAt,
            seenAt: githubIssues.changesSeenAt,
            decidedAt: githubIssues.decidedAt,
          })
          .from(githubIssues)
          .innerJoin(workItems, eq(workItems.id, githubIssues.workItemId))
          .where(
            and(
              eq(githubIssues.disposition, ADDED),
              isNull(workItems.deletedAt),
              notInArray(workItems.status, [...ISSUE_CHANGES_IGNORED_STATUSES]),
              // 変化がある行だけ。`findChanges` が null にする行と同じ決めである。
              or(
                isNotNull(githubIssues.bodyEditedAt),
                gt(githubIssues.newCommentCount, 0),
              ),
            ),
          )
          .orderBy(workItems.number)
          .all()
          .map(
            ({ workItemId, seenAt, decidedAt, ...changes }) =>
              [workItemId, { ...changes, since: seenAt ?? decidedAt }] as const,
          ),
      );
    },

    acknowledgeChanges(workItemId, seenAt) {
      // 読んでから書くまでを1つのトランザクションにする。間に別の回が書き換えても、読んだ値で起点を決めない。
      return db.transaction(
        (tx): AcknowledgeOutcome => {
          const row = tx
            .select({
              bodyEditedAt: githubIssues.bodyEditedAt,
              newComments: githubIssues.newCommentCount,
              latestCommentAt: githubIssues.latestCommentAt,
              changesSeenAt: githubIssues.changesSeenAt,
              decidedAt: githubIssues.decidedAt,
            })
            .from(githubIssues)
            .where(
              and(
                eq(githubIssues.workItemId, workItemId),
                eq(githubIssues.disposition, ADDED),
              ),
            )
            .get();
          if (row === undefined) return "nothing";
          if (row.bodyEditedAt === null && row.newComments === 0) {
            return "nothing";
          }
          const latest = latestChangeAt(row);
          const since = row.changesSeenAt ?? row.decidedAt;
          // 見つけた変化に、利用者がまだ見ていないものがあるか。時刻のない変化は、見せられないので、見たものとして消す。
          const newer = latest !== null && latest > seenAt;
          // 起点は、利用者が見た時刻までにする。見つけた変化より先へは進めない。後ろへも戻さない。
          const seen = latest === null || latest < seenAt ? latest : seenAt;
          const moved = seen !== null && seen > since ? seen : since;
          tx.update(githubIssues)
            .set({
              changesSeenAt: moved,
              // 見ていない変化があるときは、消さずに残す。次の回が、新しい起点から数え直す。
              ...(newer
                ? {}
                : {
                    bodyEditedAt: null,
                    newCommentCount: 0,
                    latestCommentAt: null,
                  }),
            })
            .where(eq(githubIssues.workItemId, workItemId))
            .run();
          return newer ? "kept" : "cleared";
        },
        { behavior: "immediate" },
      );
    },

    addItem({ item, issue, labeledAt, at, images, imageFailures }) {
      // 作業項目と記録は、1つのトランザクションで書く。どちらかだけが残ると、同じ Issue から、作業項目がもう1つできるため。
      // IMMEDIATE で始める理由は、sqlite-work-item-repository.ts の `move` と同じ。
      return db.transaction(
        (tx) => {
          const existing = tx
            .select({ disposition: githubIssues.disposition })
            .from(githubIssues)
            .where(eq(githubIssues.githubNodeId, issue.id))
            .get();
          if (existing?.disposition === ADDED) return "already_added";
          insertWorkItem(tx, item, images, imageFailures);
          const values = {
            repositoryFullName: issue.repository,
            repositoryGithubId: issue.repositoryId,
            number: issue.number,
            url: issue.url,
            disposition: ADDED,
            declineReason: null,
            labeledAt,
            workItemId: item.id,
            decidedAt: at,
          };
          tx.insert(githubIssues)
            .values({ githubNodeId: issue.id, ...values })
            .onConflictDoUpdate({
              target: githubIssues.githubNodeId,
              set: values,
            })
            .run();
          return "added";
        },
        { behavior: "immediate" },
      );
    },
  };
}
