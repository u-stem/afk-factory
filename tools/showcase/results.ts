/**
 * 結果の文を持つタスクの見本。調査と、マージされた PR の監査。
 *
 * 報告の中身は、調査の見本(`investigation-fixtures.ts`)の報告を、
 * サーバーが報告を整える関数(`toInvestigationReport`)に通して、実行に書く。
 */

import { seedAuditHistory } from "@tools/showcase/audit-fixtures";
import { seedAuditableItem } from "@tools/showcase/auditable-fixtures";
import {
  AUDIT_CLEAN_ITEM,
  AUDIT_RECORDED_ITEM,
  INVESTIGATION_ITEMS,
  investigationOutputFor,
} from "@tools/showcase/investigation-fixtures";
import { eq } from "drizzle-orm";

import {
  type AuditSighting,
  readAuditDefects,
} from "@/server/domain/audit-attribution";
import {
  type InvestigationReport,
  toInvestigationReport,
  unstructuredInvestigationReport,
} from "@/server/domain/investigation";
import { audits, runs } from "@/server/infrastructure/db/schema";

import { type ShowcaseContext, stableId } from "./context";

const STORE_WEB = "acme/store-web";

// 監査の題の初め。サーバーが付ける題(`mergedAuditText`)と同じ。
const AUDIT_TITLE_PREFIX = "マージ済みの PR の監査: ";

const TEST_EXPECTATION = "期待値を変えたテストを、レビューの必須の指摘にする";
const UNASKED_FORMATTING = "頼まれていない整形を、差分から外させる";

/** 題から、サーバーが保存する調査報告を作る。 */
function reportFor(title: string): InvestigationReport {
  const output = investigationOutputFor(title);
  const report =
    output.kind === "structured"
      ? toInvestigationReport(output.report)
      : unstructuredInvestigationReport([output.text]);
  if (report === undefined) throw new Error(`No report for ${title}`);
  return report;
}

/** 調査のタスクの、足し方。 */
type InvestigationSeed = {
  readonly key: string;
  readonly title: string;
  readonly description: string;
  readonly repository: string;
  /** 終わり方。`reported` は確認待ち、`done` は人が読んで完了にした後、`failed` は報告が書けなかった。 */
  readonly end: "reported" | "done" | "failed";
  readonly agoMinutes: number;
};

const INVESTIGATIONS: readonly InvestigationSeed[] = [
  {
    key: "investigation",
    title: INVESTIGATION_ITEMS.cart.title,
    description: INVESTIGATION_ITEMS.cart.description,
    repository: STORE_WEB,
    end: "reported",
    agoMinutes: 60 * 5,
  },
  {
    key: "investigation-plain",
    title: INVESTIGATION_ITEMS.logging.title,
    description: INVESTIGATION_ITEMS.logging.description,
    repository: "acme/store-api",
    end: "reported",
    agoMinutes: 60 * 6,
  },
  {
    key: "investigation-long",
    title: INVESTIGATION_ITEMS.long.title,
    description: INVESTIGATION_ITEMS.long.description,
    repository: "acme/store-api",
    end: "reported",
    agoMinutes: 60 * 7,
  },
  {
    key: "investigation-done",
    title: INVESTIGATION_ITEMS.search.title,
    description: INVESTIGATION_ITEMS.search.description,
    repository: STORE_WEB,
    end: "done",
    agoMinutes: 60 * 26,
  },
  {
    key: "investigation-broken",
    title: INVESTIGATION_ITEMS.broken.title,
    description: INVESTIGATION_ITEMS.broken.description,
    repository: STORE_WEB,
    end: "failed",
    agoMinutes: 60 * 8,
  },
];

/** 調査のタスクを足す。調査は PR を作らず、結果を残して確認待ち(`reported`)になる。 */
function seedInvestigations(context: ShowcaseContext): void {
  const { addItem, addRun, move } = context;
  for (const seed of INVESTIGATIONS) {
    addItem(seed.key, {
      title: seed.title,
      kind: "investigation",
      description: seed.description,
      product: "store",
      repository: seed.repository,
      createdAgoMinutes: seed.agoMinutes + 30,
    });
    const runKey = `${seed.key}-1`;
    const failed = seed.end === "failed";
    addRun(seed.key, runKey, {
      repository: seed.repository,
      startedAgoMinutes: seed.agoMinutes,
      durationMinutes: 11,
      result: failed ? "failed" : "succeeded",
      phase: "reporting",
      costUsd: 1.1,
      changes: failed
        ? {
            failureKind: "no_result",
            failureDetail: "The agent returned no report",
          }
        : { report: reportFor(seed.title) },
    });
    move(seed.key, "todo", "running", {
      reason: "start",
      agoMinutes: seed.agoMinutes,
      runKey,
    });
    if (failed) {
      move(seed.key, "running", "failed", {
        reason: "no_result",
        agoMinutes: seed.agoMinutes - 11,
        runKey,
      });
      continue;
    }
    move(seed.key, "running", "reported", {
      reason: "reported",
      agoMinutes: seed.agoMinutes - 11,
      runKey,
    });
    if (seed.end === "done") {
      move(seed.key, "reported", "done", {
        reason: "confirmed",
        actor: "human",
        agoMinutes: seed.agoMinutes - 60,
      });
    }
  }
}

/** 監査のタスクの、足し方。 */
type AuditSeed = {
  readonly key: string;
  readonly title: string;
  /** 見直す PR を作った実行の鍵。 */
  readonly originRunKey: string;
  readonly end: "reported" | "audit_clean" | "audit_recorded";
  readonly sightings: readonly AuditSighting[];
  readonly agoMinutes: number;
};

const AUDIT_SEEDS: readonly AuditSeed[] = [
  {
    key: "audit",
    title: `${AUDIT_TITLE_PREFIX}acme/store-web#105`,
    originRunKey: "post-merge-failed-1",
    end: "reported",
    sightings: [
      {
        index: 0,
        severity: "critical",
        stage: "レビュー",
        target: "ファクトリーの仕組み",
        proposal: { kind: "new", title: TEST_EXPECTATION },
        aspect: "acceptance",
      },
      {
        index: 1,
        severity: "minor",
        stage: "実装",
        target: "両方",
        proposal: { kind: "new", title: UNASKED_FORMATTING },
        aspect: null,
      },
    ],
    agoMinutes: 60 * 3,
  },
  {
    key: "audit-clean",
    title: AUDIT_CLEAN_ITEM.title,
    originRunKey: "merged-1",
    end: "audit_clean",
    sightings: [],
    agoMinutes: 60 * 4,
  },
  {
    key: "audit-recorded",
    title: AUDIT_RECORDED_ITEM.title,
    originRunKey: "answered-1",
    end: "audit_recorded",
    sightings: [
      {
        index: 0,
        severity: "minor",
        stage: "実装",
        target: "ファクトリーの仕組み",
        proposal: { kind: "new", title: UNASKED_FORMATTING },
        aspect: null,
      },
    ],
    agoMinutes: 60 * 2,
  },
];

/** マージされた PR の監査を足す。追加元は `audit` で、見直した PR と、挙げた提案の数えを持つ。 */
function seedAudits(context: ShowcaseContext): void {
  const { addItem, addRun, move, ago, db } = context;
  for (const seed of AUDIT_SEEDS) {
    const origin = context.runs.findById(context.runId(seed.originRunKey));
    if (origin === undefined) throw new Error(`No run ${seed.originRunKey}`);
    addItem(seed.key, {
      title: seed.title,
      kind: "investigation",
      description: AUDIT_CLEAN_ITEM.description,
      source: "audit",
      product: "store",
      repository: STORE_WEB,
      createdAgoMinutes: seed.agoMinutes + 30,
    });
    // 見直すのは、マージした PR である。マージのコミットは、その実行が持つ値を写す。
    const merged = db
      .select({ sha: runs.mergeCommitSha })
      .from(runs)
      .where(eq(runs.id, origin.id))
      .get();
    if (merged?.sha === null || merged === undefined) {
      throw new Error(`The run ${seed.originRunKey} was not merged`);
    }
    db.insert(audits)
      .values({
        workItemId: context.itemId(seed.key),
        runId: origin.id,
        mergeCommitSha: merged.sha,
        createdAt: ago(seed.agoMinutes + 30),
        basis: "sample",
      })
      .run();
    const runKey = `${seed.key}-1`;
    addRun(seed.key, runKey, {
      repository: STORE_WEB,
      startedAgoMinutes: seed.agoMinutes,
      durationMinutes: 8,
      result: "succeeded",
      phase: "reporting",
      costUsd: 0,
      changes: { report: reportFor(seed.title) },
    });
    move(seed.key, "todo", "running", {
      reason: "start",
      agoMinutes: seed.agoMinutes,
      runKey,
    });
    // 結果を残した実行が終わるときに、サーバーは指摘を提案に数え、プロダクトのコードの不具合を残す。「問題なし」と記録だけの監査は、確認待ちを通らずに完了になる。
    const finishing = {
      agoMinutes: seed.agoMinutes - 8,
      runKey,
      auditSightings: seed.sightings,
      auditUnreadable: 0,
      auditDefects: readAuditDefects(reportFor(seed.title).findings),
    };
    if (seed.end === "reported") {
      move(seed.key, "running", "reported", {
        reason: "reported",
        ...finishing,
      });
    } else {
      move(seed.key, "running", "done", { reason: seed.end, ...finishing });
    }
  }
}

/**
 * 調査と監査を足す。監査の後には、過去の監査と、監査を頼めるタスクも足す。
 *
 * @param context 見本を書く道具。
 */
export function seedResults(context: ShowcaseContext): void {
  seedInvestigations(context);
  seedAudits(context);
  // 過去の監査3件と、案の扱いと、案から足したタスク。見直す PR は、PR を作った実行のうち、監査のないものを使う。
  seedAuditHistory(context.db, context.now);
  context.register(
    "auditable",
    seedAuditableItem(context.db, context.now, {
      id: stableId("item", "auditable"),
      productId: context.productId("store"),
      repository: STORE_WEB,
    }),
  );
}
