/**
 * 改善の案の画面と、統計の「監査」のタブを撮る見本。見本の流れが足した本物の監査(「指摘あり」の1件)に、過去の監査を3件足す。
 *
 * 本物の足す回は、終わっていない監査があるうちは、次の監査を足さない。案の回数を変えて見せるため、見本の DB に、監査と、その報告が確定した記録を直に書く。
 * 書き方は、サーバーが書くものと同じである(作業項目の保存先を通して、状態を移す)。
 *
 * 足した後の案は、次のとおりである。番号は、足した順で、本物の監査が先に2つ挙げる。
 * 未決の案が残るので、サイドバーの「改善の案」には、見本を撮るどの画面でも、未決の数(2件)が添わる。
 * 画面の区画は、一覧が #1、#2、#3、#5、作業項目にした案が #7、見送った案が #4 と #6 である。
 * - #1 期待値を変えたテストを…: 4回。本物の監査と3件が挙げる。重さは重大。未決
 * - #2 頼まれていない整形を…: 2回。本物の監査と、ファクトリー側だけの監査が挙げる。未決
 * - #3 PR の本文に…: 3回。1件の監査が2件の指摘で挙げるが、1回と数える。対応する。作業項目は足していない(「作業項目を足す」のボタンが出る)
 * - #4 登録の前の確かめで…: 1回。見送る
 * - #5 検証の失敗を…: 2回。対応する。案から足した作業項目が、最後に挙がる前に完了している(リンクと「完了後に再発」と「作業項目を足す」のボタンが出る)
 * - #6 設計の確認で…: 1回。見送る
 * - #7 実装の前に…: 1回。対応する。案から足した作業項目が、最後に挙がった後に完了している(「作業項目にした案」の区画に並ぶ)
 * 足した3件の監査は、人が完了にした状態で、終了のタブに並ぶ。
 * 足した3件の監査は、報告を持つ実行を1つずつ持つ。「作業項目を足す」の下書きが、指摘の見出しと本文を、この報告から読む。
 * 案から足した作業項目は、完了にして、終了のタブに並べる。待機中のままにすると、ほかの一覧を変え、見本のファクトリーが着手するため。
 */

import { and, asc, isNotNull, notInArray, sql } from "drizzle-orm";

import type { AuditSighting } from "@/server/domain/audit-attribution";
import type { AuditProposalTreatment } from "@/server/domain/audit-proposal";
import type { InvestigationReport } from "@/server/domain/investigation";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import {
  auditProposals as auditProposalsTable,
  audits,
  runs,
} from "@/server/infrastructure/db/schema";
import { createSqliteAuditProposalLinkStore } from "@/server/infrastructure/db/sqlite-audit-proposal-link-store";
import { createSqliteAuditProposalStore } from "@/server/infrastructure/db/sqlite-audit-proposal-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

// 本物の監査が挙げる案の題。見本の報告(`investigation-fixtures.ts`)の「改善の案」と同じ題にして、同じ案に寄せる。
const TEST_EXPECTATION = "期待値を変えたテストを、レビューの必須の指摘にする";
const PR_BODY = "PR の本文に、変更の理由を書かせる";
const READINESS = "登録の前の確かめで、受け入れ条件を聞き返させる";
const FAILED_CHECK = "検証の失敗を、入力待ちの前に直させる";
const DESIGN_FILES = "設計の確認で、変更するファイルの一覧を先に読ませる";
const NEARBY_CODE = "実装の前に、近くのコードの書き方を読ませる";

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

// 案ごとの、見本の指摘の見出しと本文。報告の指摘に書く。本文の先頭の3行は、サーバーが頼む形と同じである(`attributionInstructions`)。
const FINDING_TEXTS: ReadonlyMap<
  string,
  { readonly heading: string; readonly body: string }
> = new Map([
  [
    TEST_EXPECTATION,
    {
      heading: "テストの期待値を、実装に合わせて書き換えている",
      body: "失敗したテストの期待値を、実装の結果に合わせて直している。レビューは、これを見逃した。",
    },
  ],
  [
    PR_BODY,
    {
      heading: "PR の本文に、変更の理由がない",
      body: "本文が、変更の中身を並べるだけで、なぜ変えたかを書いていない。レビューは、本文から意図を読めず、頼まれていない変更を見分けられなかった。",
    },
  ],
  [
    READINESS,
    {
      heading: "受け入れ条件がないまま、着手している",
      body: "登録の前の確かめが、受け入れ条件の不足を、聞き返さなかった。",
    },
  ],
  [
    FAILED_CHECK,
    {
      heading: "検証の失敗を、直さないまま、入力待ちにしている",
      body: "検証が落ちたまま、エージェントが入力を求めた。落ちた検証を、先に直させる。",
    },
  ],
  [
    DESIGN_FILES,
    {
      heading: "設計が、変更するファイルを挙げていない",
      body: "設計の確認で、変更するファイルの一覧を読めなかった。",
    },
  ],
  [
    NEARBY_CODE,
    {
      heading: "近くのコードの書き方に、合わせていない",
      body: "実装が、同じ層の近くのコードと違う書き方をしている。実装の前に、近くのコードを読ませる。",
    },
  ],
]);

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
      finding(5, "minor", "実装", NEARBY_CODE),
    ],
    unreadable: 1,
  },
];

// 題で決める、案の扱い。決めないものは、未決のまま残す。
const TREATMENTS: ReadonlyMap<string, AuditProposalTreatment> = new Map([
  [PR_BODY, "accepted"],
  [FAILED_CHECK, "accepted"],
  [NEARBY_CODE, "accepted"],
  [READINESS, "dismissed"],
  [DESIGN_FILES, "dismissed"],
]);

// 案から足した作業項目。題で結ぶ案を決め、足した日を、今から遡る日数で持つ。完了にして、足した日に終わらせる。
// 検証の失敗の案(#5)は、足した日が、最後に挙がった日(2日前)より前なので、完了の後に再発した形になる。
// 実装の前の案(#7)は、足した日が、最後に挙がった日より後なので、作業項目にした形になる。
const LINKED_ITEMS: readonly {
  readonly title: string;
  readonly daysAgo: number;
}[] = [
  { title: FAILED_CHECK, daysAgo: 4 },
  { title: NEARBY_CODE, daysAgo: 1 },
];

// 監査の報告。指摘は、報告の並びの位置が、記録(`finding_index`)と同じになるように並べる。
// 指摘の見出しは、重さの印(`【中】` など)で始める。本文は、先頭の3行を、サーバーが頼む形で書く。
function reportOf(audit: SeededAudit): InvestigationReport {
  const marks = { critical: "【重大】", moderate: "【中】", minor: "【軽微】" };
  const last = Math.max(...audit.sightings.map((sighting) => sighting.index));
  return {
    overview: null,
    conclusion: "指摘あり",
    confidence: null,
    confidenceReason: null,
    findings: Array.from({ length: last + 1 }, (_, index) => {
      const sighting = audit.sightings.find((found) => found.index === index);
      if (sighting === undefined || sighting.proposal.kind !== "new") {
        throw new Error(`The audit fixtures have no finding at ${index}`);
      }
      const text = FINDING_TEXTS.get(sighting.proposal.title);
      if (text === undefined) {
        throw new Error(`No text for ${sighting.proposal.title}`);
      }
      return {
        title: `${marks[sighting.severity]}${text.heading}`,
        body: [
          `防げた段: ${sighting.stage}`,
          `直す所: ${sighting.target}`,
          `改善の案: 新規: ${sighting.proposal.title}`,
          "",
          text.body,
        ].join("\n"),
        references: [],
      };
    }),
    scope: [],
    unverified: [],
    nextSteps: [],
    unstructured: false,
    truncated: false,
  };
}

/**
 * 見本の DB に、過去の監査と、案の扱いと、案から足した作業項目を足す。
 *
 * 見直す PR は、PR を作った実行のうち、まだ監査のないものから、リポジトリと番号の順に選ぶ。足す件数より少なければ、投げる。
 * 監査は、報告を持つ実行を足す。案から足した作業項目は、2つの案(#5、#7)に1つずつ結び、完了にする。
 *
 * @param db 見本の DB の接続。
 * @param now 今の時刻。報告が確定した日は、ここから遡る。
 */
export function seedAuditHistory(db: AppDatabase, now: Date): void {
  const items = createSqliteWorkItemRepository(db);
  const runRepository = createSqliteRunRepository(db);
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
    // 監査の実行と、その報告。指摘の見出しと本文は、案から足す作業項目の下書きが読む。
    // PR を作る実行ではないので、費用も時間も0にして、統計の数字を変えない。
    const auditRunId = Bun.randomUUIDv7();
    runRepository.add({
      extensionRepository: null,
      extensionSha: null,
      id: auditRunId,
      workItemId: id,
      attempt: 1,
      repository: run.repository,
      branch: `audit/${position + 1}`,
      startedAt: at,
    });
    runRepository.update(auditRunId, {
      result: "succeeded",
      finishedAt: at,
      report: reportOf(audit),
    });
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
  // 対応する案の2つ(#5、#7)から、作業項目を足した形にする。足した項目は、足した日に、完了にする。
  const linkStore = createSqliteAuditProposalLinkStore(db);
  for (const linked of LINKED_ITEMS) {
    const proposalNumber = numbers.get(linked.title);
    if (proposalNumber === undefined) {
      throw new Error(`No proposal titled ${linked.title}`);
    }
    const addedAt = new Date(now.getTime() - linked.daysAgo * DAY_MS);
    const linkedId = Bun.randomUUIDv7();
    const added = linkStore.addLinkedWorkItem({
      item: {
        id: linkedId,
        title: linked.title,
        kind: "chore",
        description: "",
        productId: null,
        repository: null,
        source: "ui",
        status: "todo",
        causedBy: null,
        pattern: null,
        createdAt: addedAt,
        updatedAt: addedAt,
      },
      proposalNumber,
    });
    if (!added) throw new Error("The linked work item was not added");
    items.finish(linkedId, "todo", "done", {
      at: addedAt,
      actor: "human",
      reason: "no_change_needed",
      runId: null,
    });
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
