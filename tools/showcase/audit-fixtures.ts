/**
 * 提案の画面と、統計の「品質」のタブの監査の数の見本。見本が先に足した監査(「指摘あり」の1件)に、過去の監査を3件足す。
 *
 * 本物の足す回は、終わっていない監査があるうちは、次の監査を足さない。案の回数を変えて見せるため、見本の DB に、監査と、その報告が確定した記録を直に書く。
 * 書き方は、サーバーが書くものと同じである(タスクの保存先を通して、状態を移す)。
 *
 * 足した後の案は、次のとおりである。番号は、足した順で、本物の監査が先に2つ挙げる。見本には設定の行き先がないので、候補は、タスクにならずに残る。
 * - #1 期待値を変えたテストを…: 4回。本物の監査と3件が挙げる。重さは重大。タスクの候補
 * - #2 頼まれていない整形を…: 2回。本物の監査と、ファクトリー側だけの監査が挙げる。タスクの候補
 * - #3 PR の本文に…: 3回。1件の監査が2件の指摘で挙げるが、1回と数える。タスクの候補
 * - #4 登録の前の確かめで…: 1回。見送った
 * - #5 検証の失敗を…: 2回。案から足したタスクが完了した後に始めた作業でも、挙がっている(修正後の回数が出る)
 * - #6 設計の確認で…: 1回。見送った
 * - #7 実装の前に…: 1回。案から足したタスクが、今、完了している
 * - #8 レビューの担当に、同じ種類の入力を…: 1回。1回だけ
 * いちばん新しい過去の監査は、プロダクトの不具合も1件見つけている。直すタスクは、完了にして、履歴に並べる。
 * 足した3件の監査は、人が完了にした状態で、履歴に並ぶ。
 * 足した3件の監査は、報告を持つ実行を1つずつ持つ。案の詳細が、指摘の見出しと本文を、この報告から読む。
 * 案から足したタスクは、完了にして、履歴に並べる。着手待ちのままにすると、ほかの一覧を変え、見本のファクトリーが始めるため。
 */

import { and, asc, eq, inArray, isNotNull, notInArray } from "drizzle-orm";

import type {
  AuditDefectFinding,
  AuditSighting,
} from "@/server/domain/audit-attribution";
import { auditDefectDraft } from "@/server/domain/audit-defect-draft";
import type { InvestigationReport } from "@/server/domain/investigation";
import type { NewWorkItem } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  auditProposals as auditProposalsTable,
  audits,
  repositories,
  runs,
} from "@/server/infrastructure/db/schema";
import { createSqliteAuditProposalLinkStore } from "@/server/infrastructure/db/sqlite-audit-proposal-link-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

// 本物の監査が挙げる案の題。見本の報告(`investigation-fixtures.ts`)の「提案」と同じ題にして、同じ案に寄せる。
const TEST_EXPECTATION = "期待値を変えたテストを、レビューの必須の指摘にする";
const PR_BODY = "PR の本文に、変更の理由を書かせる";
const READINESS = "登録の前の確かめで、受け入れ条件を聞き返させる";
const FAILED_CHECK = "検証の失敗を、入力待ちの前に直させる";
const DESIGN_FILES = "設計の確認で、変更するファイルの一覧を先に読ませる";
const NEARBY_CODE = "実装の前に、近くのコードの書き方を読ませる";
const SAME_KIND = "レビューの担当に、同じ種類の入力をまとめて試させる";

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
    aspect: "acceptance",
  };
}

// 案ごとの、見本の指摘の見出しと本文。報告の指摘に書く。本文の先頭の4行は、サーバーが頼む形と同じである(`attributionInstructions`)。
const FINDING_TEXTS: ReadonlyMap<
  string,
  { readonly heading: string; readonly body: string }
> = new Map([
  [
    TEST_EXPECTATION,
    {
      heading: "テストの期待値を、実装に合わせて書き換えている",
      body: [
        "在庫が0の商品のテストが落ちたので、期待値を「売り切れ」から「残り0点」に書き換えています。頼みは「売り切れと出す」なので、直すのは実装のほうでした。",
        "",
        "レビューは、変わったテストの行を読んでいますが、期待値が変わった理由を確かめていません。指摘は、変数の名前についての1件だけでした。",
        "",
        "期待値を変えた行を、必ず説明させる決まりがあれば、レビューで止められました。",
      ].join("\n"),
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
      body: [
        "型検査が落ちたまま、エージェントが入力を求めて止まっています。落ちた理由は、消し忘れた引数の1つで、人に聞く必要はありませんでした。",
        "",
        "記録には、検証の出力を読んだ跡がありません。止まる前に、落ちた検証を読ませて直させれば、人を待たせずに進めました。",
      ].join("\n"),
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
  [
    SAME_KIND,
    {
      heading: "空の番号だけを断り、同じ種類の入力が残っている",
      body: "空の文字列は断るようになったが、空白だけの文字列は、まだ通る。レビューは、指摘した入力だけを試して、直ったと判断している。",
    },
  ],
]);

/** 足す監査1件。`daysAgo` は、報告が確定した日の、今から遡る日数。 */
type SeededAudit = {
  readonly daysAgo: number;
  readonly sightings: readonly AuditSighting[];
  /** 案を読めなかった指摘の数。 */
  readonly unreadable: number;
  /** 見つけた、プロダクトのコードの不具合。報告の指摘には載せない。 */
  readonly defect?: AuditDefectFinding;
};

// 監査が見つけた、プロダクトのコードの不具合。サーバーが足すのと同じタスクにする。
const DEFECT: AuditDefectFinding = {
  severity: "moderate",
  title: "支払い方法を変えた直後に注文すると、前の支払い方法で請求される",
  body: [
    "支払い方法を選び直してすぐに注文した人が、選んだものとは違うカードで請求されます。画面には新しい支払い方法が出るので、明細を見るまで気づけません。",
    "",
    "**観察したこと**",
    "",
    "- `selectPayment` は、保存の応答を待たずに画面を更新する",
    "- `placeOrder` は、サーバーに保存してある支払い方法を読む",
    "- 保存に1秒かかる条件で試すと、前のカードで注文が通った",
    "",
    "**直し方**",
    "",
    "注文の要求に、画面で選んだ支払い方法の ID を含める。",
  ].join("\n"),
  references: ["src/checkout/payment.ts:48", "src/checkout/order.ts:22"],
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
      finding(6, "moderate", "レビュー", SAME_KIND),
    ],
    unreadable: 1,
    defect: DEFECT,
  },
];

// 人が前に見送った案。
const DISMISSED_TITLES = [READINESS, DESIGN_FILES];

// 案から足したタスク。題で結ぶ案を決め、足して完了にした日を、今から遡る日数で持つ。
// 検証の失敗の案は、完了にした日より後に始めた作業でも挙がるので、直した後にまた挙がった形になる。
const LINKED_ITEMS: readonly {
  readonly title: string;
  readonly daysAgo: number;
}[] = [
  { title: FAILED_CHECK, daysAgo: 4 },
  { title: NEARBY_CODE, daysAgo: 0 },
];

// 監査の報告。指摘は、報告の並びの位置が、記録(`finding_index`)と同じになるように並べる。
// 指摘の見出しは、重さの印(`【中】` など)で始める。本文は、先頭の4行を、サーバーが頼む形で書く。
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
          `提案: 新規: ${sighting.proposal.title}`,
          `観点: ${sighting.aspect ?? "なし"}`,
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

// リポジトリを登録したプロダクト。登録がなければ未定にする。
function placeOf(
  db: AppDatabase,
  fullName: string,
): { readonly productId: string | null; readonly repository: string | null } {
  const row = db
    .select({ productId: repositories.productId })
    .from(repositories)
    .where(eq(repositories.fullName, fullName))
    .get();
  return row === undefined
    ? { productId: null, repository: null }
    : { productId: row.productId, repository: fullName };
}

// 不具合を直すタスク。サーバーが、監査の報告を確定するときに足すものと同じである(`createMakeDefectItems`)。
function fixOf(
  defect: AuditDefectFinding,
  source: {
    readonly db: AppDatabase;
    readonly audit: string;
    readonly run: {
      readonly repository: string;
      readonly prNumber: number | null;
      readonly workItemId: string;
    };
    readonly at: Date;
  },
): NewWorkItem {
  const { db, run, at } = source;
  const auditNumber = createSqliteWorkItemRepository(db).findById(
    source.audit,
  )?.number;
  if (auditNumber === undefined) throw new Error("No audit for the defect");
  return {
    id: Bun.randomUUIDv7(),
    ...auditDefectDraft(defect, {
      auditNumber,
      pullRequest: `${run.repository}#${run.prNumber}`,
    }),
    kind: "bug",
    ...placeOf(db, run.repository),
    source: "audit_defect",
    status: "todo",
    causedBy: run.workItemId,
    pattern: null,
    createdAt: at,
    updatedAt: at,
  };
}

/**
 * 見本の DB に、過去の監査と、見つけた不具合を直すタスクと、案の扱いと、案から足したタスクを足す。
 *
 * 見直す PR は、PR を作った実行のうち、まだ監査のないものから、リポジトリと番号の順に選ぶ。足す件数より少なければ、投げる。
 * 監査は、報告を持つ実行を足す。案から足したタスクは、2つの案(#5、#7)に1つずつ結び、完了にする。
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
      workItemId: runs.workItemId,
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
      ...placeOf(db, run.repository),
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
    // 監査の実行と、その報告。指摘の見出しと本文は、案から足すタスクの下書きが読む。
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
    const fixes =
      audit.defect === undefined
        ? []
        : [fixOf(audit.defect, { db, audit: id, run, at })];
    // 実際の流れと同じく、着手待ちから進行中を経て、確認待ちにする。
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
      addedItems: fixes,
    });
    for (const fix of fixes) {
      items.finish(fix.id, "todo", "done", {
        at: new Date(at.getTime() + HOUR_MS),
        actor: "human",
        reason: "no_change_needed",
        runId: null,
      });
    }
    // 人が読んで、完了にした。確認待ちの調査として、一覧の要対応に並ばないようにする。
    items.finish(id, "reported", "done", {
      at: new Date(at.getTime() + HOUR_MS),
      actor: "human",
      reason: "confirmed",
      runId: null,
    });
  });
  const numbers = new Map(
    db
      .select()
      .from(auditProposalsTable)
      .all()
      .map((row) => [row.title, row.number]),
  );
  const numberOf = (title: string): number => {
    const number = numbers.get(title);
    if (number === undefined) throw new Error(`No proposal titled ${title}`);
    return number;
  };
  db.update(auditProposalsTable)
    .set({ treatment: "dismissed" })
    .where(inArray(auditProposalsTable.number, DISMISSED_TITLES.map(numberOf)))
    .run();
  const linkStore = createSqliteAuditProposalLinkStore(db);
  for (const linked of LINKED_ITEMS) {
    const addedAt = new Date(now.getTime() - linked.daysAgo * DAY_MS);
    const linkedId = Bun.randomUUIDv7();
    linkStore.addWorkItem({
      item: {
        id: linkedId,
        title: linked.title,
        kind: "chore",
        description: "",
        productId: null,
        repository: null,
        source: "audit_proposal",
        status: "todo",
        causedBy: null,
        pattern: null,
        createdAt: addedAt,
        updatedAt: addedAt,
      },
      proposalNumber: numberOf(linked.title),
    });
    items.finish(linkedId, "todo", "done", {
      at: addedAt,
      actor: "human",
      reason: "no_change_needed",
      runId: null,
    });
  }
}
