import {
  prepareMergedAuditItem,
  writeMergedAuditItem,
} from "@/server/application/merged-audit-item";
import type { AuditProposalStore } from "@/server/application/ports/audit-proposal-store";
import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { MergedAuditStore } from "@/server/application/ports/merged-audit-store";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { createWorkItemAssembler } from "@/server/application/work-item-assembler";
import {
  AUDIT_MAX_TRIES,
  AUDIT_SAMPLE_WINDOW_MS,
  AUDIT_WINDOW_MS,
  auditBasisOf,
  type AuditChoice,
  type AuditReason,
  chooseAudits,
  mayAudit,
} from "@/server/domain/merged-audit";

export type AddMergedAudit = () => Promise<void>;

/**
 * マージされた、ファクトリー自身の PR を1件選び、見直す調査のタスクとして足すユースケースを作る。
 *
 * 足す理由は3つある(`AuditBasis`)。注意が必要な変更の PR の監査(`caution`)と、大きい変更の PR の監査(`many_lines`)と、抜き取り(`sample`)である。
 * 1回分の流れは、次のとおりである。
 * 1. 設定の「マージした PR の監査」(`mergedAudit`)が切れていれば、何も読まずに終える
 * 2. 終わっていない監査が、上限(設定の `auditOpenItemLimit`)に達していれば、何も読まずに終える。足す理由を問わない
 * 3. 期間(`AUDIT_WINDOW_MS`)の中にマージされ、まだ監査していない PR を読み、注意が必要な変更、大きい変更、ほかの順に、同じなら新しい順に、足す先が決まるものを並べる(`chooseAudits`)。なければ終える
 * 4. 先頭から、足せるまで、1件ずつ試す。試すのは、`AUDIT_MAX_TRIES` 件までである
 *    - 足す理由は、PR の変更の要約から決める(`auditBasisOf`)
 *    - 理由に照らして足してはいけないとき(`mayAudit`)は、読まずに次の PR を試す。抜き取りは、過去の `AUDIT_SAMPLE_WINDOW_MS` の間に足した数が、1日の数の上限(設定の `auditDailySampleLimit`)に達していれば、足さない
 *    - 記録を読めないか、例外になったか、タスクの決まりに合わない PR は、記録して、次の PR を試す
 *    - 毎回、同じ PR で止まらないため
 * 5. 決まった文のタイトルと説明を、いまある提案を添えて作り(`mergedAuditText`)、タスクの決まりに合うかを、画面や MCP の入口と同じ道具で確かめる
 * 6. タスク(種別は調査、状態は着手待ち、追加元は `audit`)と、見直す PR の記録を、足す理由とともに、1つのトランザクションで書く
 *    - 書く前に、同じトランザクションの中で、足してよいかを読み直す。足してはいけなければ、何も書かずに終える
 *
 * 5 と 6 は、人が頼む監査(`createRequestMergedAudit`)と同じ部品(`merged-audit-item.ts`)で行う。
 * 1回に足すのは、1件までである。
 * 足すのは、ふつうの調査のタスクである。着手は、調査の着手の決まりに従い、自動進行が入っていなければ始まらない。
 * 結果は、調査と同じに、確認待ちで人に出る。結果から、ファクトリーは何も足さず、何も変えない。
 * GitHub には何も書かず、この回ではエージェントを起こさない。
 * 数えてから足すまでの間に、await を挟まない。保存先は同期で、サーバーは1つのプロセスなので、同時の呼び出しも1つずつ通る。
 * 記録に書くログは、固定の文と、リポジトリの名前と、足す理由だけである。タスクのタイトルと説明は書かない。
 * 例外は `onError` に渡し、その回を終える。渡す側は、例外の文をログに書かない。
 *
 * 回は1時間ごとに流れるので、先頭の候補が止まったままだと、同じ見送りが毎回起こる。
 * 候補ごとの見送りのログ(記録を読めない、置けない)と、候補の例外は、サーバーを起こしてから、同じ PR(実行の ID)で1度だけ出す。
 * 足したことと、先に足されたことのログ、時計のずれのログ、回全体の例外は、毎回出す。
 * 必ず監査する PR は先に試すので、まだ見直していないものが残るあいだ、抜き取りは試す順が回ってこないことがある。
 *
 * @param deps 設定とタスクとプロダクトの保存先、監査の保存先、提案の台帳、時刻と ID の ports、サーバーを止めたか、記録の出し先。
 * @returns 1回分を流す関数。
 */
export function createAddMergedAudit(deps: {
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly workItems: Pick<WorkItemRepository, "countUnfinishedBySource">;
  readonly products: Pick<
    ProductRepository,
    "findById" | "listRegisteredRepositories"
  >;
  readonly audits: MergedAuditStore;
  /** 監査の頼みに載せる、いまある提案を読む。 */
  readonly proposals: Pick<AuditProposalStore, "known">;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
  readonly isStopped: () => boolean;
  readonly log: (message: string) => void;
  readonly onError: (error: unknown) => void;
  /** 投げられた値を、書かずに数える先。もう書いた PR の失敗は、`onError` の代わりに、ここへ渡す。 */
  readonly countError: (error: unknown) => void;
}): AddMergedAudit {
  const assembler = createWorkItemAssembler(deps);
  // 見送りか例外を、もう出した PR(実行の ID)。サーバーを起こし直すまで覚える。
  const reported = new Set<string>();

  // 候補ごとの記録を、PR ごとに1度だけ出す。出したときだけ、`emit` を呼ぶ。もう出していれば、`suppressed` を呼ぶ。
  function reportOnce(
    runId: string,
    emit: () => void,
    suppressed?: () => void,
  ): void {
    if (reported.has(runId)) {
      suppressed?.();
      return;
    }
    reported.add(runId);
    emit();
  }

  return async () => {
    if (deps.isStopped()) return;
    try {
      const settings = deps.settings.get();
      if (!settings.mergedAudit) return;
      const limits = {
        openItems: settings.auditOpenItemLimit,
        dailySamples: settings.auditDailySampleLimit,
      };
      const now = deps.clock.now();
      const openCount = deps.workItems.countUnfinishedBySource("audit");
      if (openCount >= limits.openItems) return;
      const sampledCount = deps.audits.countSampledAfter(
        now.getTime() - AUDIT_SAMPLE_WINDOW_MS,
      );
      const choices = chooseAudits({
        candidates: deps.audits.listCandidates(now.getTime() - AUDIT_WINDOW_MS),
        repositories: deps.products.listRegisteredRepositories(),
      });
      let warned = false;
      for (const choice of choices.slice(0, AUDIT_MAX_TRIES)) {
        const reason = {
          basis: auditBasisOf(choice.candidate.changeSummary),
          limits,
        };
        if (!mayAudit(reason, { openCount, sampledCount })) {
          // 足した時刻が今より先の抜き取りは、時計が追いつくまで、1日の数に入り続ける。止まった理由を、回に1度だけ残す。
          if (!warned && deps.audits.countSampledAfter(now.getTime()) > 0) {
            warned = true;
            deps.log(
              "Skipped the audit: the time of the last audit is later than now",
            );
          }
          continue;
        }
        try {
          if (attempt(choice, reason) !== "skipped") return;
        } catch (error) {
          // この PR は、記録に読めない値があるなどで足せない。次の PR を試す。
          reportOnce(
            choice.candidate.runId,
            () => deps.onError(error),
            () => deps.countError(error),
          );
        }
      }
    } catch (error) {
      deps.onError(error);
    }
  };

  // 1件を足してみる。足したか、足してはいけない状態になったか、止められたときは、回を終える(`ended`)。この PR だけ足せないときは `skipped`。
  function attempt(
    choice: AuditChoice,
    reason: AuditReason,
  ): "ended" | "skipped" {
    const name = `${choice.repository}#${choice.candidate.prNumber}`;
    const prepared = prepareMergedAuditItem({ ...deps, assembler }, choice);
    if (prepared.kind === "unreadable") {
      reportOnce(choice.candidate.runId, () =>
        deps.log(`Skipped the audit of ${name}: could not read its records`),
      );
      return "skipped";
    }
    if (prepared.kind === "unplaceable") {
      reportOnce(choice.candidate.runId, () =>
        deps.log(`Skipped the audit of ${name}: could not place it`),
      );
      return "skipped";
    }
    if (deps.isStopped()) return "ended";
    const { added } = writeMergedAuditItem(
      { ...deps, assembler },
      { fields: prepared.fields, choice, reason },
    );
    deps.log(
      added
        ? `Added an audit of ${name} (basis: ${reason.basis})`
        : `Skipped the audit of ${name}: another audit was added first`,
    );
    return "ended";
  }
}
