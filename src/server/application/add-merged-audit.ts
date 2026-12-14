import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { MergedAuditStore } from "@/server/application/ports/merged-audit-store";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { createWorkItemAssembler } from "@/server/application/work-item-assembler";
import {
  AUDIT_WINDOW_MS,
  chooseAudit,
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
 * 3. 期間(`AUDIT_WINDOW_MS`)の中にマージされ、まだ監査していない PR を読み、危険度の高い順、同じなら新しい順に、足す先が決まる最初の1件を選ぶ(`chooseAudit`)。なければ終える
 * 4. 決まった文のタイトルと説明を作り(`mergedAuditText`)、作業項目の決まりに合うかを、画面や MCP の入口と同じ道具で確かめる。合わなければ、足さずに記録する
 * 5. 作業項目(種別は調査、状態は待機中、追加元は `audit`)と、見直す PR の記録を、1つのトランザクションで書く
 *
 * 足すのは、ふつうの調査の項目である。着手は、調査の着手の決まりに従い、自動進行が入っていなければ始まらない。
 * 結果は、調査と同じに、確認待ちで人に出る。結果から、ファクトリーは何も足さず、何も変えない。
 * GitHub には何も書かず、この回ではエージェントを起こさない。
 * 数えてから足すまでの間に、await を挟まない。保存先は同期で、サーバーは1つのプロセスなので、同時の呼び出しも1つずつ通る。
 * 記録に書くログは、固定の文と、リポジトリの名前だけである。作業項目のタイトルと説明は書かない。
 * 例外は `onError` に渡し、その回を終える。渡す側は、例外の文をログに書かない。
 *
 * @param deps 設定と作業項目とプロダクトの保存先、監査の保存先、時刻と ID の ports、サーバーを止めたか、記録の出し先。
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
      const allowed = mayAudit({
        openCount: deps.workItems.countUnfinishedBySource("audit"),
        latestAddedAt: deps.audits.latestAddedAt(),
        now,
      });
      if (!allowed) return;
      const choice = chooseAudit({
        candidates: deps.audits.listCandidates(now.getTime() - AUDIT_WINDOW_MS),
        repositories: deps.products.listRegisteredRepositories(),
      });
      if (choice === undefined) return;
      const evidence = deps.audits.readEvidence(choice.candidate);
      if (evidence === undefined) {
        deps.log(
          `Skipped the audit of ${choice.repository}#${choice.candidate.prNumber}: could not read its records`,
        );
        return;
      }
      const fields = assembler.validate(
        {
          ...mergedAuditText(
            {
              candidate: choice.candidate,
              evidence,
              repository: choice.repository,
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
        deps.log(
          `Skipped the audit of ${choice.repository}#${choice.candidate.prNumber}: could not place it`,
        );
        return;
      }
      if (deps.isStopped()) return;
      deps.audits.add({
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
        `Added an audit of ${choice.repository}#${choice.candidate.prNumber}`,
      );
    } catch (error) {
      deps.onError(error);
    }
  };
}
