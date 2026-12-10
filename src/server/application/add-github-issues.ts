import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { GithubIssues } from "@/server/application/ports/github-issues";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type {
  IssueIntakeStore,
  IssueLocation,
} from "@/server/application/ports/issue-intake-store";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import {
  cleanIssueText,
  declineReasonOfErrors,
  ISSUE_OPEN_ITEM_LIMIT,
  type IssueDeclineReason,
  type IssueRoute,
  issueRoutes,
  judgeIssueTrust,
  newestLabeledEvent,
  placementOfRoute,
  shouldJudgeIssue,
} from "@/server/domain/issue-intake";
import {
  createWorkItem,
  DEFAULT_WORK_ITEM_KIND,
  validateWorkItemInput,
} from "@/server/domain/work-item";

export type AddGithubIssues = () => Promise<void>;

/**
 * ラベルを付けた GitHub の Issue を、作業項目として足すユースケースを作る。
 *
 * 1回分の流れは、次のとおりである。
 * 1. 設定で Issue からの追加が切れていれば、GitHub に問い合わせずに終える
 * 2. 生きているプロダクトの、登録したリポジトリと使うラベルから、読む組を決める(`issueRoutes`)。どのプロダクトにも登録していないリポジトリは、読まない
 *    接頭辞が決まりを外れているプロダクトは、飛ばして記録する。ほかのプロダクトは止めない
 * 3. 組ごとに、リポジトリを読む。読めなければ、その組を飛ばして記録する。回数の上限に当たったときは、残りの組も、この回は読まない
 *    ラベルがリポジトリになければ、作る。作れなくても、この回は止めない。次の回に、また試す
 * 4. 読んだ Issue のうち、まだ決めていない Issue と、断って、その後にラベルを付け直した Issue(`shouldJudgeIssue`)だけを、確かめる
 * 5. ラベルを付けた人と、その後の編集を確かめる(`judgeIssueTrust`)。確かめられなければ、断った理由を記録する
 * 6. タイトルと本文から、描画で見えない文を除き(`cleanIssueText`)、作業項目の決まりに合うかを、画面や MCP の入口と同じ関数で確かめる(`validateWorkItemInput`)。合わなければ、理由を記録する
 * 7. 終わっていない、Issue から足した作業項目が上限(`ISSUE_OPEN_ITEM_LIMIT`)に達していれば、足さず、記録もしない。次の回に、また足せるか確かめる
 * 8. 作業項目と記録を、1つのトランザクションで書く(`IssueIntakeStore.addItem`)
 *
 * 足した作業項目は、待機中で、種別は既定の機能にし、入口は `github_issue` にする。
 * 登録したリポジトリと使うラベルが、1つのプロダクトに決まるときは、そのプロダクトとリポジトリにする。
 * 複数のプロダクトが同じリポジトリを同じラベルで登録しているときは、プロダクトとリポジトリを決めない。
 * タイトルと本文は、足した時点の文を写す。足した後の編集と、ラベルの付け外しは、作業項目に反映しない。
 * 足したときは、着手の確かめを促す。待機中の項目が、次の間隔を待たずに始まるため。
 * 待つ間に設定が切れたときは、その先を足さない。
 * 記録に書くログは、英語の1行である。タイトルと本文は書かない。
 *
 * @param deps 設定、プロダクト、作業項目の保存先、GitHub の Issue を読む ports、Issue の扱いの保存先、時刻と ID の ports、着手の確かめを促す関数、記録の出し先。
 *   `onError` は、1つの組を扱う途中の例外を渡す。その組だけを飛ばし、残りの組を続ける。
 * @returns 1回分を流す関数。GitHub に問い合わせるので、数秒かかることがある。
 */
export function createAddGithubIssues(deps: {
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly products: Pick<ProductRepository, "listIntakeProducts" | "findById">;
  readonly workItems: Pick<WorkItemRepository, "countUnfinishedBySource">;
  readonly github: GithubIssues;
  readonly store: IssueIntakeStore;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
  /** 作業項目を足した後に呼ぶ。着手の確かめを、次の間隔を待たずに始めるため。 */
  readonly onMayStart: () => void;
  readonly log: (message: string) => void;
  readonly onError: (error: unknown) => void;
}): AddGithubIssues {
  const enabled = () => deps.settings.get().issueIntake;

  // 1つの組を扱う。回数の上限に当たったか、設定が切れたら `stop` を返し、残りの組を読まない。足した数を返す。
  async function addFor(
    route: IssueRoute,
  ): Promise<{ readonly added: number; readonly stop: boolean }> {
    const answer = await deps.github.readLabeledIssues(
      route.repository,
      route.label,
    );
    if (!answer.ok) {
      deps.log(
        `Skipped the Issues of ${route.repository}: could not read them (${answer.failure})`,
      );
      return { added: 0, stop: answer.failure === "gh_rate_limited" };
    }
    const labeled = answer.value;
    if (labeled === null) {
      deps.log(
        `Skipped the Issues of ${route.repository}: the repository is not readable`,
      );
      return { added: 0, stop: false };
    }
    if (!labeled.labelExists) await createLabel(route);
    // 待つ間に、設定が切れたかもしれない。切れていれば、足さない。この先の流れは、待たずに同期で進む。
    if (!enabled()) return { added: 0, stop: true };
    if (labeled.truncated) {
      deps.log(
        `Read only part of the Issues of ${route.repository}: more Issues carry the label ${route.label} than one round reads`,
      );
    }
    const { viewerId, repository, issues } = labeled;
    const records = deps.store.findRecords(issues.map((issue) => issue.id));
    const placement = placementOfRoute(route);
    let added = 0;
    let left = 0;
    for (const issue of issues) {
      const newest = issue.readable
        ? (newestLabeledEvent(issue, route.label)?.at ?? null)
        : null;
      if (!shouldJudgeIssue(records.get(issue.id), newest)) continue;
      const location: IssueLocation = {
        id: issue.id,
        repository: repository.fullName,
        repositoryId: repository.id,
        number: issue.number,
        url: issue.url,
      };
      const where = `${repository.fullName}#${issue.number}`;
      const decline = (reason: IssueDeclineReason, labeledAt: Date | null) => {
        deps.store.recordDeclined(location, {
          reason,
          labeledAt,
          at: deps.clock.now(),
        });
        deps.log(`Declined the Issue ${where}: ${reason}`);
      };
      if (!issue.readable) {
        decline("unverifiable", null);
        continue;
      }
      const trust = judgeIssueTrust(issue, viewerId, route.label);
      if (!trust.trusted) {
        decline(trust.reason, trust.labeledAt);
        continue;
      }
      const text = cleanIssueText(issue);
      // 作業項目の決まりは、画面や MCP の入口と同じ関数で確かめる。合わない入力は、ここで切って、決まりを写さない。
      const fields = validateWorkItemInput(
        {
          title: text.title,
          kind: DEFAULT_WORK_ITEM_KIND,
          description: text.body,
          productId: placement.productId,
          repository: placement.repository,
        },
        (productId) =>
          deps.products
            .findById(productId)
            ?.repositories.map((registered) => registered.fullName),
      );
      if (!fields.ok) {
        const reason = declineReasonOfErrors(fields.errors);
        if (reason === undefined) {
          // 文のせいではない誤り(プロダクトが消えた、リポジトリが外れた)は、断らない。次の回に、決め直す。
          deps.log(`Skipped the Issue ${where}: could not place it`);
        } else {
          decline(reason, trust.labeledAt);
        }
        continue;
      }
      // 上限に達していれば、足さず、記録もしない。次の回に、また足せるか確かめる。
      if (
        deps.workItems.countUnfinishedBySource("github_issue") >=
        ISSUE_OPEN_ITEM_LIMIT
      ) {
        left += 1;
        continue;
      }
      const outcome = deps.store.addItem({
        item: createWorkItem(
          fields.value,
          {
            generateId: () => deps.idGenerator.generate(),
            now: () => deps.clock.now(),
          },
          { source: "github_issue", status: "todo" },
        ),
        issue: location,
        labeledAt: trust.labeledAt,
        at: deps.clock.now(),
      });
      if (outcome === "added") {
        added += 1;
        deps.log(`Added the Issue ${where} as a work item`);
      }
    }
    // 毎回の記録が増えすぎないよう、見送った数を、1回の読み出しにつき1行にまとめる。
    if (left > 0) {
      deps.log(
        `Left ${left} Issue(s) of ${repository.fullName} for a later round: ${ISSUE_OPEN_ITEM_LIMIT} work items from Issues are not finished`,
      );
    }
    return { added, stop: false };
  }

  async function createLabel(route: IssueRoute): Promise<void> {
    const created = await deps.github.createLabel(
      route.repository,
      route.label,
    );
    if (!created.ok) {
      deps.log(
        `Could not create the label ${route.label} in ${route.repository} (${created.failure})`,
      );
    } else if (created.outcome === "created") {
      deps.log(`Created the label ${route.label} in ${route.repository}`);
    }
  }

  return async () => {
    if (!enabled()) return;
    const { products, unreadable } = deps.products.listIntakeProducts();
    for (const product of unreadable) {
      deps.log(`Skipped a product for the Issues: ${product.reason}`);
    }
    const routes = issueRoutes(products, deps.settings.get().issueLabelPrefix);
    let added = 0;
    for (const route of routes) {
      try {
        const result = await addFor(route);
        added += result.added;
        if (result.stop) break;
      } catch (error) {
        deps.onError(error);
      }
    }
    if (added > 0) deps.onMayStart();
  };
}
