import type {
  IntakeFailure,
  IntakeReadOutcome,
} from "@/server/application/github-intake-status";
import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { GithubIssues } from "@/server/application/ports/github-issues";
import type { GithubReviewPullRequests } from "@/server/application/ports/github-review-pull-requests";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type {
  PullRequestIntakeStore,
  PullRequestLocation,
  PullRequestRecord,
} from "@/server/application/ports/pull-request-intake-store";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { createWorkItemAssembler } from "@/server/application/work-item-assembler";
import {
  type IssueRoute,
  issueRoutes,
  newestLabelTime,
  orderByLabelTime,
  shouldJudgeIssue,
} from "@/server/domain/issue-intake";
import {
  type GithubPullRequest,
  judgePullRequest,
  type PullRequestDeclineReason,
  reviewTitle,
  type UnreadablePullRequest,
} from "@/server/domain/pull-request-intake";
import { consentedHead } from "@/server/domain/pull-request-review";
import { REVIEW_KIND } from "@/server/domain/work-item";

export type AddGithubPullRequests = () => Promise<IntakeReadOutcome>;

// 読んだ PR 1つと、それを答えた読み出しの、読み手とリポジトリ。
type Candidate = {
  readonly pullRequest: GithubPullRequest | UnreadablePullRequest;
  readonly viewerId: string;
  readonly repository: { readonly id: string; readonly fullName: string };
};

// 足すレビューのタスクは、この種別だけを受ける。
const REVIEW_KINDS = [REVIEW_KIND];

/**
 * ラベルを付けた GitHub の PR を、レビューのタスクとして足すユースケースを作る。
 *
 * 1回分の流れは、次のとおりである。
 * 1. 設定で PR のレビューが切れていれば、GitHub に問い合わせずに終える。入っていれば、実行が進んでいる間に付け直されたラベルを、実行が終わったタスクから、再レビューにする(`startPendingRelabels`)
 * 2. 生きているプロダクトの、登録したリポジトリと使うラベルから、読む組を決める(`issueRoutes`)。どのプロダクトにも登録していないリポジトリは、読まない
 *    接頭辞が決まりを外れているプロダクトは、飛ばして記録し、読めなかったものに数える。ほかのプロダクトは止めない
 * 3. リポジトリごとに、使うラベルを1つずつ読む。読めなければ、そのリポジトリを飛ばして記録する。回数の上限に当たったときは、残りのリポジトリも、この回は読まない
 *    読んだ PR は、ID でまとめる。ラベルがリポジトリになければ、作る。作れなくても、この回は止めない。次の回に、また試す
 * 4. 読んだ PR のうち、まだ決めていない PR と、断って、その後にラベルを付け直した PR(`shouldJudgeIssue`)だけを、確かめる
 * 5. PR ごとに、付いている使うラベルを、ラベルごとに確かめ、行き先を決める(`judgePullRequest`)。足せるラベルがなければ、断った理由を記録する
 *    断った PR には、何も書かない。記録だけを残す
 * 6. 題を、`owner/name#番号 のレビュー` にし(`reviewTitle`)、タスクの決まりに合うかを、画面や MCP の入口と同じ道具で確かめる(`createWorkItemAssembler`)。説明は空にする。PR の本文は写さない
 *    決まりに合わないのは、プロダクトが消えたか、リポジトリが外れたときだけである。断らず、次の回に決め直す
 * 7. 終わっていない、PR から足したタスクが上限(設定の `pullRequestOpenItemLimit`)に達していれば、足さず、記録もしない。次の回に、また足せるか確かめる
 * 8. タスクと記録を、1つのトランザクションで書く(`PullRequestIntakeStore.addItem`)
 *
 * 同意した先頭のコミットは、信頼できたラベルの時刻から `REVIEW_CONSENT_WINDOW_MS` 以内に読んだときだけ記録する(`consentedHead`)。超えたときは、記録せず、読むだけの方式になる。
 * タスクにした PR は、信頼できたラベルが記録より新しいときに、タスクの状態に合わせて扱う(`relabel`)。
 * - 着手待ち、保留、失敗、中止のタスクは、同意を書き換える
 * - 確認待ちのタスクは、同意を書き換え、着手待ちに戻して、再レビューを始める
 * - 進行中と一時停止のタスクは、同意を書き換えず、付け直しを残す。実行が終わって確認待ちになったタスクは、次の回の初めに、再レビューを始める(`startPendingRelabels`)
 * - 完了したタスクと、削除したタスクは、新しいタスクを足す。このときも、足せる数の上限(設定の `pullRequestOpenItemLimit`)を数える
 * 1つの組で足すものは、ラベルを付けた時刻の古い順に足す(`orderByLabelTime`)。足した順に、着手待ちの末尾に並ぶ。
 * 足したタスクは、着手待ちで、種別はレビューにし、入口は `github_pull_request` にする。
 * 足せるラベルを使うプロダクトが、1つに決まるときは、そのプロダクトとリポジトリにする。
 * 2つ以上のプロダクトに決まるときは、プロダクトとリポジトリを決めない。
 * PR を書いた人と、フォークかは、ここでは読まない。レビューの方式は、着手の準備で、PR を読み直して決める。
 * 足したときは、着手の確かめを促す。着手待ちのタスクが、次の間隔を待たずに始まるため。
 * 待つ間に設定が切れたときは、その先を足さない。
 * 記録に書くログは、英語の1行である。題と本文は書かない。
 * 毎回同じ文になるログ(プロダクトを飛ばしたこと、ラベルを作れなかったこと、足せなかった数、置けなかった PR)は、前の回と同じ間は出さない。
 *
 * @param deps 設定、プロダクト、タスクの保存先、GitHub の PR を読む ports、ラベルを作る ports、PR の扱いの保存先、時刻と ID の ports、着手の確かめを促す関数、記録の出し先。
 *   `onError` は、1つのリポジトリを扱う途中の例外を渡す。そのリポジトリだけを飛ばし、残りを続ける。
 * @returns 1回分を流す関数。GitHub に問い合わせるので、数秒かかることがある。
 *   読んだ結果(`IntakeReadOutcome`)を返す。設定が切れていれば、読む途中で切れたときも含めて `off` である。読めなかったリポジトリとプロダクトは、理由と一緒に `failures` に並べる。
 */
export function createAddGithubPullRequests(deps: {
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly products: Pick<ProductRepository, "listIntakeProducts" | "findById">;
  readonly workItems: Pick<WorkItemRepository, "countUnfinishedBySource">;
  readonly github: Pick<GithubReviewPullRequests, "readLabeledPullRequests">;
  /** ラベルを作る。Issue の読み出しと同じ操作を使う。 */
  readonly labels: Pick<GithubIssues, "createLabel">;
  readonly store: PullRequestIntakeStore;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
  /** タスクを足した後に呼ぶ。着手の確かめを、次の間隔を待たずに始めるため。 */
  readonly onMayStart: () => void;
  readonly log: (message: string) => void;
  readonly onError: (error: unknown) => void;
}): AddGithubPullRequests {
  const enabled = () => deps.settings.get().pullRequestReview;
  const assembler = createWorkItemAssembler(deps);

  // 毎回の回で同じ文になる記録は、前の回と同じ間は、出さない。ログが同じ行で埋まらないようにするため。
  // 記録のキーごとに、最後に出した文を覚える。メモリだけに持ち、サーバーを起こし直すと忘れる。
  const lastNoted = new Map<string, string>();
  const note = (key: string, message: string) => {
    if (lastNoted.get(key) === message) return;
    lastNoted.set(key, message);
    deps.log(message);
  };
  // 起きなくなった記録は忘れる。また起きたときに、出すため。
  const forget = (key: string) => {
    lastNoted.delete(key);
  };
  // 接頭辞が同じ記録のうち、今回の回で出さなかったものを忘れる。
  const forgetOthers = (prefix: string, current: ReadonlySet<string>) => {
    for (const key of lastNoted.keys()) {
      if (key.startsWith(prefix) && !current.has(key)) forget(key);
    }
  };

  // タスクにした PR に、ラベルが付け直されていれば、タスクの状態に合わせて、新しい同意として扱う。
  // 付け直しは、信頼できたラベル(ログインしているユーザーが付けたもの)の時刻が、記録した時刻より新しいことで見分ける。
  // ほかの人が付けたラベルの時刻は、数えない。
  // ラベルから読むまでが長いときは、同意した先頭を持たせない(`consentedHead`)。
  // タスクの状態ごとの扱いは、`PullRequestIntakeStore.relabel` が決める。完了したタスクと、消したタスクには、新しいタスクを足す。
  // 戻り値の `started` は、再レビューか新しいタスクを始めたこと、`left` は、足せる数の上限のために、新しいタスクを見送ったこと。
  function relabel(
    pullRequest: GithubPullRequest,
    record: PullRequestRecord,
    route: IssueRoute,
    viewerId: string,
    repositoryName: string,
    placing: Set<string>,
  ): "started" | "left" | "none" {
    const where = `${repositoryName}#${pullRequest.number}`;
    const verdict = judgePullRequest(pullRequest, viewerId, route);
    if (!verdict.accepted) return "none";
    if (
      record.triggeredAt !== null &&
      verdict.trustedLabeledAt.getTime() <= record.triggeredAt.getTime()
    ) {
      return "none";
    }
    const now = deps.clock.now();
    const change = {
      triggeredAt: verdict.trustedLabeledAt,
      headSha: consentedHead(
        pullRequest.headSha,
        verdict.trustedLabeledAt,
        now,
      ),
      at: now,
    };
    const key = `consent|${pullRequest.id}`;
    let outcome = deps.store.relabel(pullRequest.id, {
      ...change,
      replacement: null,
    });
    if (outcome === "needs_replacement") {
      // 上限に達していれば、足さない。次の回に、また足せるか確かめる。
      if (
        deps.workItems.countUnfinishedBySource("github_pull_request") >=
        deps.settings.get().pullRequestOpenItemLimit
      ) {
        return "left";
      }
      const fields = assembler.validate(
        {
          title: reviewTitle({
            repository: repositoryName,
            number: pullRequest.number,
          }),
          kind: REVIEW_KIND,
          description: "",
          productId: verdict.productId,
          repository: verdict.repository,
        },
        REVIEW_KINDS,
      );
      if (!fields.ok) {
        // プロダクトが消えた、リポジトリが外れたときは、次の回に、決め直す。
        const placeKey = `place|${route.repository}|${pullRequest.id}`;
        placing.add(placeKey);
        note(placeKey, `Skipped the pull request ${where}: could not place it`);
        return "none";
      }
      outcome = deps.store.relabel(pullRequest.id, {
        ...change,
        replacement: assembler.assemble(fields.value, {
          source: "github_pull_request",
          status: "todo",
        }),
      });
    }
    if (outcome === "touched") {
      note(
        key,
        `Kept the new label of the pull request ${where}: its review is running, and a re-review starts after it`,
      );
      return "none";
    }
    forget(key);
    if (outcome === "rereview") {
      deps.log(
        `Started a re-review of the pull request ${where}: the label was added again`,
      );
      return "started";
    }
    if (outcome === "replaced") {
      deps.log(`Added the pull request ${where} as a review item again`);
      return "started";
    }
    return "none";
  }

  // 1つの組(リポジトリ)を扱う。回数の上限に当たったか、設定が切れたら `stop` を返し、残りの組を読まない。足した数を返す。
  async function addFor(route: IssueRoute): Promise<{
    readonly added: number;
    readonly stop: boolean;
    // 読めなかった理由。読めたときは、ない。
    readonly failure?: IntakeFailure["reason"];
    // 途中で設定が切れて、残りを読まずに止めたか。
    readonly off?: boolean;
  }> {
    // ラベルごとに1回ずつ読み、PR を ID でまとめる。同じ PR が、複数のラベルの答えに入るため。
    // 確かめる読み手とリポジトリは、その PR を最初に返した答えのものにする。確かめと、足す行き先と、同意した先頭を、同じ答えにそろえる。
    const candidates = new Map<string, Candidate>();
    const missing: string[] = [];
    for (const entry of route.labels) {
      const answer = await deps.github.readLabeledPullRequests(
        route.repository,
        entry.label,
      );
      if (!answer.ok) {
        note(
          readKey(route.repository),
          `Skipped the pull requests of ${route.repository}: could not read them (${answer.failure})`,
        );
        return {
          added: 0,
          stop: answer.failure === "gh_rate_limited",
          failure: answer.failure,
        };
      }
      const labeled = answer.value;
      if (labeled === null) {
        note(
          readKey(route.repository),
          `Skipped the pull requests of ${route.repository}: the repository is not readable`,
        );
        return { added: 0, stop: false, failure: "repository_unreadable" };
      }
      // 登録した ID と、答えた ID が違えば、別のリポジトリを読んでいる。作り直されたか、名前を取られたため、足さず、ラベルも作らない。
      if (route.githubId !== null && labeled.repository.id !== route.githubId) {
        note(
          readKey(route.repository),
          `Skipped the pull requests of ${route.repository}: the repository that answered is not the registered one`,
        );
        return { added: 0, stop: false, failure: "other_repository" };
      }
      if (labeled.labelExists) forget(labelKey(route.repository, entry.label));
      else missing.push(entry.label);
      const truncatedKey = `truncated|${route.repository}|${entry.label}`;
      if (labeled.truncated) {
        note(
          truncatedKey,
          `Read only part of the pull requests of ${route.repository}: more pull requests carry the label ${entry.label} than one round reads`,
        );
      } else {
        forget(truncatedKey);
      }
      for (const pullRequest of labeled.pullRequests) {
        if (candidates.has(pullRequest.id)) continue;
        candidates.set(pullRequest.id, {
          pullRequest,
          viewerId: labeled.viewerId,
          repository: labeled.repository,
        });
      }
    }
    // すべてのラベルが読めたときだけ、読めなかった記録を忘れる。1つでも読めなければ、ここまで来ない。
    forget(readKey(route.repository));
    // 待つ間に、設定が切れたかもしれない。切れていれば、GitHub に書かず、足さない。
    if (!enabled()) return { added: 0, stop: true, off: true };
    for (const label of missing) {
      await createLabel(route.repository, label);
      if (!enabled()) return { added: 0, stop: true, off: true };
    }
    // この先の流れは、待たずに同期で進む。
    const records = deps.store.findRecords([...candidates.keys()]);
    let added = 0;
    let left = 0;
    // 今回の回で、置けなかった PR の記録。置けるようになった PR は、忘れる。
    const placing = new Set<string>();
    // ラベルを付けた古い順に確かめて足す。足した順が、着手待ちに並ぶ順になるため。
    const timeOf = ({ pullRequest }: Candidate) =>
      pullRequest.readable ? newestLabelTime(pullRequest, route) : null;
    for (const candidate of orderByLabelTime(candidates.values(), timeOf)) {
      const { pullRequest, viewerId, repository } = candidate;
      const newest = timeOf(candidate);
      const record = records.get(pullRequest.id);
      // タスクにした PR は、足し直さない。ただし、ラベルを付け直したなら、タスクの状態に合わせて、新しい同意として扱う(`relabel`)。
      if (record?.disposition === "added") {
        if (pullRequest.readable) {
          const outcome = relabel(
            pullRequest,
            record,
            route,
            viewerId,
            repository.fullName,
            placing,
          );
          if (outcome === "started") added += 1;
          if (outcome === "left") left += 1;
        }
        continue;
      }
      if (
        !shouldJudgeIssue(
          record === undefined
            ? undefined
            : {
                disposition: record.disposition,
                labeledAt: record.triggeredAt,
              },
          newest,
        )
      ) {
        continue;
      }
      const location: PullRequestLocation = {
        id: pullRequest.id,
        repository: repository.fullName,
        repositoryId: repository.id,
        number: pullRequest.number,
        url: pullRequest.url,
      };
      const where = `${repository.fullName}#${pullRequest.number}`;
      const decline = (
        reason: PullRequestDeclineReason,
        triggeredAt: Date | null,
      ) => {
        deps.store.recordDeclined(location, {
          reason,
          triggeredAt,
          at: deps.clock.now(),
        });
        deps.log(`Declined the pull request ${where}: ${reason}`);
      };
      if (!pullRequest.readable) {
        decline("unverifiable", null);
        continue;
      }
      const verdict = judgePullRequest(pullRequest, viewerId, route);
      if (!verdict.accepted) {
        decline(verdict.reason, verdict.labeledAt);
        continue;
      }
      // タスクの決まりは、画面や MCP の入口と同じ道具で確かめる。題は決まった文なので、合わないのは、プロダクトとリポジトリだけである。
      const fields = assembler.validate(
        {
          title: reviewTitle({
            repository: repository.fullName,
            number: pullRequest.number,
          }),
          kind: REVIEW_KIND,
          description: "",
          productId: verdict.productId,
          repository: verdict.repository,
        },
        REVIEW_KINDS,
      );
      if (!fields.ok) {
        // プロダクトが消えた、リポジトリが外れたときは、断らない。次の回に、決め直す。
        const key = `place|${route.repository}|${pullRequest.id}`;
        placing.add(key);
        note(key, `Skipped the pull request ${where}: could not place it`);
        continue;
      }
      // 上限に達していれば、足さず、記録もしない。次の回に、また足せるか確かめる。
      if (
        deps.workItems.countUnfinishedBySource("github_pull_request") >=
        deps.settings.get().pullRequestOpenItemLimit
      ) {
        left += 1;
        continue;
      }
      const outcome = deps.store.addItem({
        item: assembler.assemble(fields.value, {
          source: "github_pull_request",
          status: "todo",
        }),
        pullRequest: location,
        triggeredAt: verdict.trustedLabeledAt,
        headSha: consentedHead(
          pullRequest.headSha,
          verdict.trustedLabeledAt,
          deps.clock.now(),
        ),
        at: deps.clock.now(),
      });
      if (outcome === "added") {
        added += 1;
        deps.log(`Added the pull request ${where} as a review item`);
      }
    }
    forgetOthers(`place|${route.repository}|`, placing);
    // 毎回の記録が増えすぎないよう、見送った数を、1つのリポジトリにつき1行にまとめ、数が変わらない間は出さない。
    if (left > 0) {
      note(
        `left|${route.repository}`,
        `Left ${left} pull request(s) of ${route.repository} for a later round: ${deps.settings.get().pullRequestOpenItemLimit} review items from pull requests are not finished`,
      );
    } else {
      forget(`left|${route.repository}`);
    }
    return { added, stop: false };
  }

  const readKey = (repository: string) => `read|${repository}`;

  const labelKey = (repository: string, label: string) =>
    `label|${repository}|${label}`;

  async function createLabel(repository: string, label: string): Promise<void> {
    const created = await deps.labels.createLabel(repository, label);
    if (!created.ok) {
      note(
        labelKey(repository, label),
        `Could not create the label ${label} in ${repository} (${created.failure})`,
      );
      return;
    }
    forget(labelKey(repository, label));
    if (created.outcome === "created") {
      deps.log(`Created the label ${label} in ${repository}`);
    }
  }

  return async () => {
    if (!enabled()) return { kind: "off" };
    // 実行が進んでいる間に受けた付け直しは、実行が終わったタスクから、再レビューを始める。
    // 終わったレビューの投稿が片付くまでは、待つ。次の実行が、そのレビューを「最新の実行」でなくしてしまうため。
    const resumed = deps.store.startPendingRelabels(deps.clock.now(), {
      postingEnabled: deps.settings.get().pullRequestReviewPosting,
    });
    for (const { repository, number } of resumed) {
      deps.log(
        `Started a re-review of the pull request ${repository}#${number}: the label was added again while its review was running`,
      );
    }
    if (resumed.length > 0) deps.onMayStart();
    const { products, unreadable } = deps.products.listIntakeProducts();
    for (const product of unreadable) {
      note(
        `product|${product.id}`,
        `Skipped a product for the pull requests: ${product.reason}`,
      );
    }
    // 直った(読める)プロダクトは忘れる。
    forgetOthers(
      "product|",
      new Set(unreadable.map((product) => `product|${product.id}`)),
    );
    // 読めなかったもの。接頭辞が読めないプロダクトは、そのリポジトリをまったく読まないので、読めなかったものに数える。
    const failures: IntakeFailure[] = unreadable.map((product) => ({
      target: "product",
      name: product.name,
      reason: "label_prefix_invalid",
    }));
    const routes = issueRoutes(products, deps.settings.get().issueLabelPrefix);
    let added = 0;
    let off = false;
    for (const [index, route] of routes.entries()) {
      try {
        const result = await addFor(route);
        added += result.added;
        if (result.failure !== undefined) {
          failures.push({
            target: "repository",
            name: route.repository,
            reason: result.failure,
          });
        }
        off = result.off === true;
        if (result.stop) {
          // 回数の上限に当たって止めたときは、残りのリポジトリを、この回は読んでいない。
          if (!off) {
            for (const rest of routes.slice(index + 1)) {
              failures.push({
                target: "repository",
                name: rest.repository,
                reason: "not_reached",
              });
            }
          }
          break;
        }
      } catch (error) {
        failures.push({
          target: "repository",
          name: route.repository,
          reason: "unexpected_error",
        });
        deps.onError(error);
      }
    }
    if (added > 0) deps.onMayStart();
    // 途中で設定が切れたら、残りを読んでいないので、読み終えたとはしない。
    if (off) return { kind: "off" };
    return { kind: "read", failures };
  };
}
