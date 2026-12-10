import { and, asc, eq, inArray, isNull } from "drizzle-orm";

import type {
  IssueIntakeStore,
  IssueRecord,
  PendingNotice,
} from "@/server/application/ports/issue-intake-store";
import {
  isIssueDeclineReason,
  isIssueDisposition,
  type IssueDisposition,
} from "@/server/domain/issue-intake";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { githubIssues, workItems } from "@/server/infrastructure/db/schema";
import { insertWorkItem } from "@/server/infrastructure/db/sqlite-work-item-repository";

// 記録に書く扱い。値は domain が決める。
const ADDED: IssueDisposition = "added";
const DECLINED: IssueDisposition = "declined";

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
 * @returns Issue の扱いの保存先。
 */
export function createSqliteIssueIntakeStore(
  db: AppDatabase,
): IssueIntakeStore {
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
      return db
        .select({
          issueId: githubIssues.githubNodeId,
          repository: githubIssues.repositoryFullName,
          number: githubIssues.number,
          workItemNumber: workItems.number,
        })
        .from(githubIssues)
        .innerJoin(workItems, eq(workItems.id, githubIssues.workItemId))
        .where(
          and(
            eq(githubIssues.disposition, ADDED),
            isNull(githubIssues.addedNoticeAt),
            isNull(workItems.deletedAt),
          ),
        )
        .orderBy(asc(githubIssues.decidedAt), asc(githubIssues.githubNodeId))
        .all()
        .map((row): PendingNotice => ({ kind: "added", ...row }));
    },

    markNoticed(notice, at) {
      db.update(githubIssues)
        .set({ addedNoticeAt: at })
        .where(
          and(
            eq(githubIssues.githubNodeId, notice.issueId),
            eq(githubIssues.disposition, ADDED),
            isNull(githubIssues.addedNoticeAt),
          ),
        )
        .run();
    },

    addItem({ item, issue, labeledAt, at }) {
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
          insertWorkItem(tx, item);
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
