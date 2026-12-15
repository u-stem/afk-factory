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
  AUDIT_WINDOW_MS,
  type AuditChoice,
  chooseAudits,
  mayAudit,
  mergedAuditText,
} from "@/server/domain/merged-audit";

export type AddMergedAudit = () => Promise<void>;

/**
 * マージされた、ファクトリー自身の PR を1件選び、見直す調査の項目として足すユースケースを作る。
 *
 * 1回分の流れは、次のとおりである。
 * 1. 設定の「マージした PR の監査」(`mergedAudit`)が切れていれば、何も読まずに終える
 * 2. 終わっていない監査があるか、前の監査から間隔(`AUDIT_MIN_INTERVAL_MS`)が過ぎていなければ、何も読まずに終える(`mayAudit`)
 * 3. 期間(`AUDIT_WINDOW_MS`)の中にマージされ、まだ監査していない PR を読み、危険度の高い順、同じなら新しい順に、足す先が決まるものを並べる(`chooseAudits`)。なければ終える
 * 4. 先頭から、足せるまで、1件ずつ試す。試すのは、`AUDIT_MAX_TRIES` 件までである
 *    - 記録を読めないか、例外になったか、作業項目の決まりに合わない PR は、記録して、次の PR を試す
 *    - 毎日、同じ PR で止まらないため
 * 5. 決まった文のタイトルと説明を、いまある改善の案を添えて作り(`mergedAuditText`)、作業項目の決まりに合うかを、画面や MCP の入口と同じ道具で確かめる
 * 6. 作業項目(種別は調査、状態は待機中、追加元は `audit`)と、見直す PR の記録を、1つのトランザクションで書く
 *    - 書く前に、同じトランザクションの中で、足してよいかを読み直す。足してはいけなければ、何も書かずに終える
 *
 * 足すのは、ふつうの調査の項目である。着手は、調査の着手の決まりに従い、自動進行が入っていなければ始まらない。
 * 結果は、調査と同じに、確認待ちで人に出る。結果から、ファクトリーは何も足さず、何も変えない。
 * GitHub には何も書かず、この回ではエージェントを起こさない。
 * 数えてから足すまでの間に、await を挟まない。保存先は同期で、サーバーは1つのプロセスなので、同時の呼び出しも1つずつ通る。
 * 記録に書くログは、固定の文と、リポジトリの名前だけである。作業項目のタイトルと説明は書かない。
 * 例外は `onError` に渡し、その回を終える。渡す側は、例外の文をログに書かない。
 *
 * @param deps 設定と作業項目とプロダクトの保存先、監査の保存先、改善の案の台帳、時刻と ID の ports、サーバーを止めたか、記録の出し先。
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
  /** 監査の頼みに載せる、いまある改善の案を読む。 */
  readonly proposals: Pick<AuditProposalStore, "known">;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
  readonly isStopped: () => boolean;
  readonly log: (message: string) => void;
  readonly onError: (error: unknown) => void;
}): AddMergedAudit {
  const assembler = createWorkItemAssembler(deps);

  return async () => {
    if (deps.isStopped()) return;
    try {
      if (!deps.settings.get().mergedAudit) return;
      const now = deps.clock.now();
      const latest = deps.audits.latestAddedAt();
      const allowed = mayAudit({
        openCount: deps.workItems.countUnfinishedBySource("audit"),
        latestAddedAt: latest,
        now,
      });
      if (!allowed) {
        // 前の監査の時刻が、今より先のときは、時計が追いつくまで足さない。止まった理由を残す。
        if (latest !== null && latest.getTime() > now.getTime()) {
          deps.log(
            "Skipped the audit: the time of the last audit is later than now",
          );
        }
        return;
      }
      const choices = chooseAudits({
        candidates: deps.audits.listCandidates(now.getTime() - AUDIT_WINDOW_MS),
        repositories: deps.products.listRegisteredRepositories(),
      });
      for (const choice of choices.slice(0, AUDIT_MAX_TRIES)) {
        try {
          if (attempt(choice) !== "skipped") return;
        } catch (error) {
          // この PR は、記録に読めない値があるなどで足せない。次の PR を試す。
          deps.onError(error);
        }
      }
    } catch (error) {
      deps.onError(error);
    }
  };

  // 1件を足してみる。足したか、足してはいけない状態になったか、止められたときは、回を終える(`ended`)。この PR だけ足せないときは `skipped`。
  function attempt(choice: AuditChoice): "ended" | "skipped" {
    const name = `${choice.repository}#${choice.candidate.prNumber}`;
    const evidence = deps.audits.readEvidence(choice.candidate);
    if (evidence === undefined) {
      deps.log(`Skipped the audit of ${name}: could not read its records`);
      return "skipped";
    }
    const fields = assembler.validate(
      {
        ...mergedAuditText(
          {
            candidate: choice.candidate,
            evidence,
            repository: choice.repository,
            proposals: deps.proposals.known(),
          },
          () => deps.idGenerator.generate(),
        ),
        kind: "investigation",
        productId: choice.productId,
        repository: choice.repository,
      },
      ["investigation"],
    );
    if (!fields.ok) {
      deps.log(`Skipped the audit of ${name}: could not place it`);
      return "skipped";
    }
    if (deps.isStopped()) return "ended";
    const added = deps.audits.add({
      item: assembler.assemble(fields.value, {
        source: "audit",
        status: "todo",
      }),
      audit: {
        runId: choice.candidate.runId,
        mergeCommitSha: choice.candidate.mergeCommitSha,
      },
    });
    deps.log(
      added
        ? `Added an audit of ${name}`
        : `Skipped the audit of ${name}: another audit was added first`,
    );
    return "ended";
  }
}
