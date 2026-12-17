/**
 * 改善の案の画面と、統計の「監査」のタブを撮る見本。見本の流れが足した本物の監査(「指摘あり」の1件)に、過去の監査を3件足す。
 *
 * 本物の足す回は、終わっていない監査があるうちは、次の監査を足さない。案の回数を変えて見せるため、見本の DB に、監査と、その報告が確定した記録を直に書く。
 * 書き方は、サーバーが書くものと同じである(作業項目の保存先を通して、状態を移す)。
 *
 * 足した後の案は、次のとおりである。番号は、足した順で、本物の監査が先に2つ挙げる。
 * 未決の案が残るので、サイドバーの「改善の案」には、見本を撮るどの画面でも、未決の数(3件)が添わる。
 * - #1 期待値を変えたテストを…: 4回。本物の監査と3件が挙げる。重さは重大。未決
 * - #2 頼まれていない整形を…: 2回。本物の監査と、ファクトリー側だけの監査が挙げる。未決
 * - #3 PR の本文に…: 3回。1件の監査が2件の指摘で挙げるが、1回と数える。対応する
 * - #4 登録の前の確かめで…: 1回。見送る
 * - #5 検証の失敗を…: 2回。未決
 * - #6 設計の確認で…: 1回。見送る
 * 足した3件の監査は、人が完了にした状態で、終了のタブに並ぶ。
 */

import { and, asc, isNotNull, notInArray, sql } from "drizzle-orm";

import type { AuditSighting } from "@/server/domain/audit-attribution";
import type { AuditProposalTreatment } from "@/server/domain/audit-proposal";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import {
  auditProposals as auditProposalsTable,
  audits,
  runs,
} from "@/server/infrastructure/db/schema";
import { createSqliteAuditProposalStore } from "@/server/infrastructure/db/sqlite-audit-proposal-store";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

// 本物の監査が挙げる案の題。見本の報告(`investigation-fixtures.ts`)の「改善の案」と同じ題にして、同じ案に寄せる。
const TEST_EXPECTATION = "期待値を変えたテストを、レビューの必須の指摘にする";
const PR_BODY = "PR の本文に、変更の理由を書かせる";
const READINESS = "登録の前の確かめで、受け入れ条件を聞き返させる";
const FAILED_CHECK = "検証の失敗を、入力待ちの前に直させる";
const DESIGN_FILES = "設計の確認で、変更するファイルの一覧を先に読ませる";

function finding(
  index: number,
  severity: AuditSighting["severity"],
  stage: AuditSighting["stage"],
  title: string,
): AuditSighting {
  return {
    index,
    severity,
    stage,
    target: "ファクトリーの仕組み",
    proposal: { kind: "new", title },
  };
}

/** 足す監査1件。`daysAgo` は、報告が確定した日の、今から遡る日数。 */
type SeededAudit = {
  readonly daysAgo: number;
  readonly sightings: readonly AuditSighting[];
  /** 案を読めなかった指摘の数。 */
  readonly unreadable: number;
};

const AUDITS: readonly SeededAudit[] = [
  {
    daysAgo: 9,
    sightings: [
      finding(0, "moderate", "レビュー", TEST_EXPECTATION),
      finding(1, "minor", "PR の本文", PR_BODY),
      finding(2, "minor", "登録の前の確かめ", READINESS),
    ],
    unreadable: 0,
  },
  {
    daysAgo: 6,
    sightings: [
      finding(0, "minor", "レビュー", TEST_EXPECTATION),
      finding(1, "moderate", "PR の本文", PR_BODY),
      finding(2, "moderate", "検証", FAILED_CHECK),
    ],
    unreadable: 0,
  },
  {
    daysAgo: 2,
    sightings: [
      finding(0, "minor", "レビュー", TEST_EXPECTATION),
      finding(1, "minor", "PR の本文", PR_BODY),
      // 同じ監査の、同じ案への2件目。1回と数える。
      finding(2, "moderate", "PR の本文", PR_BODY),
      finding(3, "minor", "検証", FAILED_CHECK),
      finding(4, "moderate", "設計", DESIGN_FILES),
    ],
    unreadable: 1,
  },
];

// 題で決める、案の扱い。決めないものは、未決のまま残す。
const TREATMENTS: ReadonlyMap<string, AuditProposalTreatment> = new Map([
  [PR_BODY, "accepted"],
  [READINESS, "dismissed"],
  [DESIGN_FILES, "dismissed"],
]);

/**
 * 見本の DB に、過去の監査と、案の扱いを足す。
 *
 * 見直す PR は、PR を作った実行のうち、まだ監査のないものから、リポジトリと番号の順に選ぶ。足す件数より少なければ、投げる。
 *
 * @param db 見本の DB の接続。
 * @param now 今の時刻。報告が確定した日は、ここから遡る。
 */
export function seedAuditHistory(db: AppDatabase, now: Date): void {
  const items = createSqliteWorkItemRepository(db);
  const candidates = db
    .select({
      id: runs.id,
      repository: runs.repository,
      prNumber: runs.prNumber,
    })
    .from(runs)
    .where(
      and(
        isNotNull(runs.prNumber),
        notInArray(runs.id, db.select({ id: audits.runId }).from(audits)),
      ),
    )
    .orderBy(asc(runs.repository), asc(runs.prNumber))
    .all();
  if (candidates.length < AUDITS.length) {
    throw new Error(
      `The audit fixtures need ${AUDITS.length} pull requests, found ${candidates.length}`,
    );
  }
  AUDITS.forEach((audit, position) => {
    const run = candidates[position];
    if (run === undefined) throw new Error("No pull request for the audit");
    const at = new Date(now.getTime() - audit.daysAgo * DAY_MS);
    const id = Bun.randomUUIDv7();
    items.add({
      id,
      title: `マージ済みの PR の監査: ${run.repository}#${run.prNumber}`,
      kind: "investigation",
      description: "",
      productId: null,
      repository: null,
      source: "audit",
      status: "todo",
      causedBy: null,
      pattern: null,
      createdAt: at,
      updatedAt: at,
    });
    db.insert(audits)
      .values({
        workItemId: id,
        runId: run.id,
        mergeCommitSha: "a".repeat(40),
        createdAt: at,
      })
      .run();
    // 実際の流れと同じく、待機中から進行中を経て、確認待ちにする。
    items.setStatus(id, "todo", "running", {
      at,
      actor: "factory",
      reason: "start",
      runId: null,
    });
    items.setStatus(id, "running", "reported", {
      at,
      actor: "factory",
      reason: "reported",
      runId: null,
      auditSightings: audit.sightings,
      auditUnreadable: audit.unreadable,
    });
    // 人が読んで、完了にした。確認待ちの調査として、自動のタブに並ばないようにする。
    items.finish(id, "reported", "done", {
      at: new Date(at.getTime() + HOUR_MS),
      actor: "human",
      reason: "confirmed",
      runId: null,
    });
  });
  const store = createSqliteAuditProposalStore(db);
  const numbers = new Map(
    db
      .select()
      .from(auditProposalsTable)
      .all()
      .map((row) => [row.title, row.number]),
  );
  for (const [title, treatment] of TREATMENTS) {
    const number = numbers.get(title);
    if (number === undefined) throw new Error(`No proposal titled ${title}`);
    store.setTreatment({ number, treatment });
  }
}

/**
 * 見本の DB を、パスから開いて、過去の監査を足す。サーバーが動いている間に呼んでよい(`markAsAudit` と同じ)。
 *
 * @param databasePath 見本の DB のパス。
 * @param now 今の時刻。
 */
export function seedAuditHistoryAt(databasePath: string, now: Date): void {
  const db = openDatabase(databasePath);
  try {
    db.run(sql`PRAGMA busy_timeout = 5000`);
    seedAuditHistory(db, now);
  } finally {
    db.$client.close();
  }
}
