import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { ImprovementProposalStore } from "@/server/application/ports/improvement-proposal-store";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { RepeatedFailureSource } from "@/server/application/ports/repeated-failure-source";
import { createWorkItemAssembler } from "@/server/application/work-item-assembler";
import {
  chooseProposal,
  IMPROVEMENT_WINDOW_MS,
  improvementProposalText,
  latestProposalAt,
  mayPropose,
} from "@/server/domain/improvement-proposal";
import { findRepeatedFailures } from "@/server/domain/repeated-failures";

export type AddImprovementProposal = () => Promise<void>;

/**
 * 同じ失敗が繰り返されているときに、原因を直す作業項目を、保留で1つ足すユースケースを作る。
 *
 * 1回分の流れは、次のとおりである。
 * 1. 終わっていない提案が上限(設定の `improvementOpenItemLimit`)に達しているか、前の提案の後にマージされた作業項目が足りなければ、何も読まずに終える(`mayPropose`)
 *    指示の見直しの項目は、追加元が同じでも、提案に数えない
 * 2. 期間(`IMPROVEMENT_WINDOW_MS`)の中の、繰り返している失敗を、検証の名前でも分けて読む
 *    追加元が `improvement` の項目の実行は、数えない。提案の実行の失敗が、次の提案の元にならないため
 * 3. 報告の並びで、提案にできる最初の失敗を選ぶ(`chooseProposal`)。なければ終える
 * 4. 決まった文のタイトルと説明を作り(`improvementProposalText`)、作業項目の決まりに合うかを、画面や MCP の入口と同じ道具で確かめる。合わなければ、足さずに記録する
 * 5. 作業項目(種別は改善、状態は保留、追加元は `improvement`)と、元の失敗の記録を、1つのトランザクションで書く
 *
 * エージェントは起こさず、GitHub にも書かない。足した項目は保留なので、実行は始まらない。
 * 自動進行の入切は見ない。保留の項目を足すだけで、何も始めないため。
 * 数えてから足すまでの間に、await を挟まない。保存先は同期で、サーバーは1つのプロセスなので、同時の呼び出しも1つずつ通る。
 * 記録に書くログは、固定の文と、リポジトリの名前だけである。失敗の詳細と、検証の名前は書かない。
 * 例外は `onError` に渡し、その回を終える。渡す側は、例外の文をログに書かない。
 *
 * @param deps 失敗した実行を読む ports、プロダクトの保存先、設定の保存先、提案の保存先、時刻と ID の ports、ミリ秒から時刻を作る関数、サーバーを止めたか、記録の出し先。
 * @returns 1回分を流す関数。
 */
export function createAddImprovementProposal(deps: {
  readonly failures: Pick<RepeatedFailureSource, "read">;
  readonly products: Pick<
    ProductRepository,
    "findById" | "listRegisteredRepositories"
  >;
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly proposals: ImprovementProposalStore;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
  /** UTC のミリ秒から、時刻を作る。application は `Date` の global を使えないので、`main.ts` が渡す。 */
  readonly dateOf: (ms: number) => Date;
  readonly isStopped: () => boolean;
  readonly log: (message: string) => void;
  readonly onError: (error: unknown) => void;
}): AddImprovementProposal {
  const assembler = createWorkItemAssembler(deps);

  return async () => {
    if (deps.isStopped()) return;
    try {
      const now = deps.clock.now();
      const records = deps.proposals.list();
      const latest = latestProposalAt(records);
      const allowed = mayPropose({
        openCount: deps.proposals.countUnfinished(),
        openLimit: deps.settings.get().improvementOpenItemLimit,
        mergedSinceLast:
          latest === null ? null : deps.proposals.countMergedSince(latest),
      });
      if (!allowed) return;
      const { groups } = findRepeatedFailures(
        deps.failures.read(
          {
            since: deps.dateOf(now.getTime() - IMPROVEMENT_WINDOW_MS),
            until: null,
          },
          { excludeSource: "improvement" },
        ),
        { byCheck: true },
      );
      const choice = chooseProposal({
        groups,
        records,
        repositories: deps.products.listRegisteredRepositories(),
        now,
      });
      if (choice === undefined) return;
      const fields = assembler.validate({
        ...improvementProposalText(choice),
        kind: "chore",
        productId: choice.productId,
        repository: choice.repository,
      });
      if (!fields.ok) {
        deps.log(
          `Skipped the improvement proposal for ${choice.repository}: could not place it`,
        );
        return;
      }
      if (deps.isStopped()) return;
      deps.proposals.add({
        item: assembler.assemble(fields.value, {
          source: "improvement",
          status: "on_hold",
        }),
        proposal: {
          repository: choice.repository,
          failureKind: choice.failureKind,
          failedCheck: choice.failedCheck,
        },
      });
      deps.log(`Added an improvement proposal for ${choice.repository}`);
    } catch (error) {
      deps.onError(error);
    }
  };
}
