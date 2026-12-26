import type {
  IntakeFailure,
  IntakeReadOutcome,
} from "@/server/application/github-intake-status";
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
import type { StartIssueImageRound } from "@/server/application/read-issue-images";
import { createWorkItemAssembler } from "@/server/application/work-item-assembler";
import {
  declineReasonOfErrors,
  type GithubIssue,
  type IssueDeclineReason,
  issueKindOf,
  type IssueRoute,
  issueRoutes,
  issueTextFor,
  judgeIssue,
  newestLabelTime,
  orderByLabelTime,
  shouldJudgeIssue,
  type UnreadableIssue,
} from "@/server/domain/issue-intake";
import { shouldNoticeDecline } from "@/server/domain/issue-notice";
import type { WorkItemImageFailure } from "@/server/domain/work-item-image";

export type AddGithubIssues = () => Promise<IntakeReadOutcome>;

// 読んだ Issue 1つと、それを答えた読み出しの、読み手とリポジトリ。
type Candidate = {
  readonly issue: GithubIssue | UnreadableIssue;
  readonly viewerId: string;
  readonly repository: { readonly id: string; readonly fullName: string };
  /** 答えを読んだ時刻。足した後の変化の見張りは、ここから数える。画像を待つ間の編集とコメントも、知らせるため。 */
  readonly readAt: Date;
};

/**
 * ラベルを付けた GitHub の Issue を、作業項目として足すユースケースを作る。
 *
 * 1回分の流れは、次のとおりである。
 * 1. 設定で Issue からの追加が切れていれば、GitHub に問い合わせずに終える
 * 2. 生きているプロダクトの、登録したリポジトリと使うラベルから、読む組を決める(`issueRoutes`)。どのプロダクトにも登録していないリポジトリは、読まない
 *    接頭辞が決まりを外れているプロダクトは、飛ばして記録し、読めなかったものに数える。ほかのプロダクトは止めない
 * 3. リポジトリごとに、使うラベルを1つずつ読む。読めなければ、そのリポジトリを飛ばして記録する。回数の上限に当たったときは、残りのリポジトリも、この回は読まない
 *    読んだ Issue は、ID でまとめる。ラベルがリポジトリになければ、作る。作れなくても、この回は止めない。次の回に、また試す
 * 4. 読んだ Issue のうち、まだ決めていない Issue と、断って、その後にラベルを付け直した Issue(`shouldJudgeIssue`)だけを、確かめる
 *    ラベルを付け直したかは、Issue に付いている、使うどのラベルでもよい(`newestLabelTime`)
 * 5. Issue ごとに、付いている使うラベルを、ラベルごとに確かめ、行き先を決める(`judgeIssue`)。足せるラベルがなければ、断った理由を記録する。理由を、ラベルを付けた本人に知らせるかも、記録する(`shouldNoticeDecline`)
 * 6. 作業項目にするタイトルと説明を決める(`issueTextFor`)。本文を書いたのがログインしているユーザーだけなら、書かれた本文を整える。それ以外は、GitHub が描いた本文の見える文にする。描いた本文がなければ、確かめられないものとして断る
 *    作業項目の決まりに合うかは、画面や MCP の入口と同じ道具で確かめる(`createWorkItemAssembler`)。合わなければ、理由を記録する
 * 7. 終わっていない、Issue から足した作業項目が上限(設定の `issueOpenItemLimit`)に達していれば、足さず、記録もしない。次の回に、また足せるか確かめる
 * 8. 確かめを通った答えの本文にある画像を取る(`createReadIssueImages`)。取れない画像があっても、項目は足す
 *    待つ間に変わりうるので、設定の入切、作業項目の決まり、件数の上限を、確かめ直す
 *    この回で画像を待つ時間が足りないか、新しい作業の開始を止めていれば、足さず、記録もしない。次の回に、また足せるか確かめる
 * 9. 作業項目と、取れた画像と、取り込めなかった枚数と、記録を、1つのトランザクションで書く(`IssueIntakeStore.addItem`)
 *
 * 1つの組で足すものは、ラベルを付けた時刻の古い順に足す(`orderByLabelTime`)。足した順に、着手待ちの末尾に並ぶ。
 * 足した作業項目は、着手待ちで、入口は `github_issue` にする。種別は、`bug` のラベルがあれば不具合、なければ既定の機能にする(`issueKindOf`)。
 * 足せるラベルを使うプロダクトが、1つに決まるときは、そのプロダクトとリポジトリにする。
 * 2つ以上のプロダクトに決まるときは、プロダクトとリポジトリを決めない。
 * タイトルと本文は、足した時点の文を写す。足した後の編集と、ラベルの付け外しは、作業項目に反映しない。
 * 足したときは、着手の確かめを促す。着手待ちの項目が、次の間隔を待たずに始まるため。
 * 待つ間に設定が切れたときは、その先を足さない。
 * 記録に書くログは、英語の1行である。タイトルと本文は書かない。
 * 毎回同じ文になるログ(プロダクトを飛ばしたこと、ラベルを作れなかったこと、足せなかった数、画像を待てずに回した数、置けなかった Issue)は、前の回と同じ間は出さない。
 *
 * @param deps 設定、プロダクト、作業項目の保存先、GitHub の Issue を読む ports、GitHub が描いた本文の HTML を Markdown にする関数、画像を取る回を始める関数、Issue の扱いの保存先、時刻と ID の ports、着手の確かめを促す関数、記録の出し先。
 *   `onError` は、1つのリポジトリを扱う途中の例外を渡す。そのリポジトリだけを飛ばし、残りを続ける。
 * @returns 1回分を流す関数。GitHub に問い合わせ、画像も待つので、1分を超えることがある。
 *   読んだ結果(`IntakeReadOutcome`)を返す。設定が切れていれば、読む途中で切れたときも含めて `off` である。読めなかったリポジトリとプロダクトは、理由と一緒に `failures` に並べる。
 */
export function createAddGithubIssues(deps: {
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly products: Pick<ProductRepository, "listIntakeProducts" | "findById">;
  readonly workItems: Pick<WorkItemRepository, "countUnfinishedBySource">;
  readonly github: Pick<GithubIssues, "readLabeledIssues" | "createLabel">;
  /** GitHub が描いた本文の HTML を、見える文だけの Markdown にする。 */
  readonly markdownOfRendered: (html: string) => string;
  readonly startImageRound: StartIssueImageRound;
  readonly store: IssueIntakeStore;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
  /** 作業項目を足した後に呼ぶ。着手の確かめを、次の間隔を待たずに始めるため。 */
  readonly onMayStart: () => void;
  readonly log: (message: string) => void;
  readonly onError: (error: unknown) => void;
}): AddGithubIssues {
  const enabled = () => deps.settings.get().issueIntake;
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
  // 数が0になったら忘れる。
  const noteCount = (key: string, count: number, message: string) => {
    if (count > 0) note(key, message);
    else forget(key);
  };
  // 接頭辞が同じ記録のうち、今回の回で出さなかったものを忘れる。
  const forgetOthers = (prefix: string, current: ReadonlySet<string>) => {
    for (const key of lastNoted.keys()) {
      if (key.startsWith(prefix) && !current.has(key)) forget(key);
    }
  };

  // 1つの組(リポジトリ)を扱う。回数の上限に当たったか、設定が切れたら `stop` を返し、残りの組を読まない。足した数を返す。
  async function addFor(
    route: IssueRoute,
    readImages: ReturnType<StartIssueImageRound>,
  ): Promise<{
    readonly added: number;
    readonly stop: boolean;
    // 読めなかった理由。読めたときは、ない。
    readonly failure?: IntakeFailure["reason"];
    // 途中で設定が切れて、残りを読まずに止めたか。
    readonly off?: boolean;
  }> {
    // ラベルごとに1回ずつ読み、Issue を ID でまとめる。同じ Issue が、複数のラベルの答えに入るため。
    // 確かめる読み手とリポジトリは、その Issue を最初に返した答えのものにする。確かめと、足す文を、同じ答えにそろえる。
    const candidates = new Map<string, Candidate>();
    const missing: string[] = [];
    for (const entry of route.labels) {
      const answer = await deps.github.readLabeledIssues(
        route.repository,
        entry.label,
      );
      if (!answer.ok) {
        deps.log(
          `Skipped the Issues of ${route.repository}: could not read them (${answer.failure})`,
        );
        return {
          added: 0,
          stop: answer.failure === "gh_rate_limited",
          failure: answer.failure,
        };
      }
      const labeled = answer.value;
      const readAt = deps.clock.now();
      if (labeled === null) {
        deps.log(
          `Skipped the Issues of ${route.repository}: the repository is not readable`,
        );
        return { added: 0, stop: false, failure: "repository_unreadable" };
      }
      // 登録した ID と、答えた ID が違えば、別のリポジトリを読んでいる。作り直されたか、名前を取られたため、足さず、ラベルも作らない。
      if (route.githubId !== null && labeled.repository.id !== route.githubId) {
        deps.log(
          `Skipped the Issues of ${route.repository}: the repository that answered is not the registered one`,
        );
        return { added: 0, stop: false, failure: "other_repository" };
      }
      if (labeled.labelExists) forget(labelKey(route.repository, entry.label));
      else missing.push(entry.label);
      if (labeled.truncated) {
        deps.log(
          `Read only part of the Issues of ${route.repository}: more Issues carry the label ${entry.label} than one round reads`,
        );
      }
      for (const issue of labeled.issues) {
        if (candidates.has(issue.id)) continue;
        candidates.set(issue.id, {
          issue,
          viewerId: labeled.viewerId,
          repository: labeled.repository,
          readAt,
        });
      }
    }
    // 待つ間に、設定が切れたかもしれない。切れていれば、GitHub に書かず、足さない。
    if (!enabled()) return { added: 0, stop: true, off: true };
    for (const label of missing) {
      await createLabel(route.repository, label);
      if (!enabled()) return { added: 0, stop: true, off: true };
    }
    const records = deps.store.findRecords([...candidates.keys()]);
    let added = 0;
    let left = 0;
    let postponed = 0;
    // 今回の回で、置けなかった Issue の記録。置けるようになった Issue は、忘れる。
    const placing = new Set<string>();
    // ラベルを付けた古い順に確かめて足す。足した順が、着手待ちに並ぶ順になるため。
    const timeOf = ({ issue }: Candidate) =>
      issue.readable ? newestLabelTime(issue, route) : null;
    for (const candidate of orderByLabelTime(candidates.values(), timeOf)) {
      const { issue, viewerId, repository, readAt } = candidate;
      const newest = timeOf(candidate);
      if (!shouldJudgeIssue(records.get(issue.id), newest)) continue;
      const location: IssueLocation = {
        id: issue.id,
        repository: repository.fullName,
        repositoryId: repository.id,
        number: issue.number,
        url: issue.url,
      };
      const where = `${repository.fullName}#${issue.number}`;
      const decline = (
        reason: IssueDeclineReason,
        labeledAt: Date | null,
        byViewer: boolean,
        // 知らせるかを決める時刻。省くと、記録する時刻と同じ。
        // 足せると決めた後の断りでは、本人のラベルだけの時刻を渡す。ほかの人のラベルが新しくても、本人の古いラベルに知らせないため。
        noticeLabeledAt: Date | null = labeledAt,
      ) => {
        const at = deps.clock.now();
        // 知らせるのは、本人のラベルで、最近付けられ、文を持つ理由のときだけ。古いラベルには、今になって知らせない。
        deps.store.recordDeclined(location, {
          reason,
          labeledAt,
          at,
          notice: shouldNoticeDecline({
            reason,
            byViewer,
            labeledAt: noticeLabeledAt,
            decidedAt: at,
          }),
        });
        deps.log(`Declined the Issue ${where}: ${reason}`);
      };
      if (!issue.readable) {
        decline("unverifiable", null, false);
        continue;
      }
      const verdict = judgeIssue(issue, viewerId, route);
      if (!verdict.accepted) {
        decline(verdict.reason, verdict.labeledAt, verdict.byViewer);
        continue;
      }
      const text = issueTextFor(issue, viewerId, deps.markdownOfRendered);
      if (text === null) {
        decline(
          "unverifiable",
          verdict.labeledAt,
          true,
          verdict.trustedLabeledAt,
        );
        continue;
      }
      // 今足せるなら、足す値を返す。足せなければ、理由に合わせて断るか、次の回に回す。
      const fieldsToAdd = () => {
        // 作業項目の決まりは、画面や MCP の入口と同じ道具で確かめる。合わない入力は、ここで切って、決まりを写さない。
        const fields = assembler.validate({
          title: text.title,
          kind: issueKindOf(issue),
          description: text.body,
          productId: verdict.productId,
          repository: verdict.repository,
        });
        if (!fields.ok) {
          const reason = declineReasonOfErrors(fields.errors);
          if (reason === undefined) {
            // 文のせいではない誤り(プロダクトが消えた、リポジトリが外れた)は、断らない。次の回に、決め直す。
            const key = `place|${route.repository}|${issue.id}`;
            placing.add(key);
            note(key, `Skipped the Issue ${where}: could not place it`);
          } else {
            decline(reason, verdict.labeledAt, true, verdict.trustedLabeledAt);
          }
          return undefined;
        }
        // 上限に達していれば、足さず、記録もしない。次の回に、また足せるか確かめる。
        if (
          deps.workItems.countUnfinishedBySource("github_issue") >=
          deps.settings.get().issueOpenItemLimit
        ) {
          left += 1;
          return undefined;
        }
        return fields.value;
      };
      // 足せない Issue の画像は、取りに行かない。
      if (fieldsToAdd() === undefined) continue;
      const images = await readImages(issue);
      if (images === undefined) {
        postponed += 1;
        continue;
      }
      // 画像を待つ間に変わりうるので、確かめ直す。ここから書き終えるまでは、待たずに同期で進む。
      if (!enabled()) return { added, stop: true, off: true };
      const fields = fieldsToAdd();
      if (fields === undefined) continue;
      const item = assembler.assemble(fields, {
        source: "github_issue",
        status: "todo",
      });
      const outcome = deps.store.addItem({
        item,
        issue: location,
        labeledAt: verdict.labeledAt,
        at: readAt,
        images: images.images.map((image) => ({
          ...image,
          id: deps.idGenerator.generate(),
          createdAt: item.createdAt,
        })),
        imageFailures: images.failures,
      });
      if (outcome === "added") {
        added += 1;
        deps.log(`Added the Issue ${where} as a work item`);
        logImageFailures(where, images.failures);
      }
    }
    forgetOthers(`place|${route.repository}|`, placing);
    // 毎回の記録が増えすぎないよう、見送った数を、1つのリポジトリにつき1行にまとめ、数が変わらない間は出さない。
    noteCount(
      `left|${route.repository}`,
      left,
      `Left ${left} Issue(s) of ${route.repository} for a later round: ${deps.settings.get().issueOpenItemLimit} work items from Issues are not finished`,
    );
    noteCount(
      `images|${route.repository}`,
      postponed,
      `Left ${postponed} Issue(s) of ${route.repository} for a later round: their images could not be waited for in this round`,
    );
    return { added, stop: false };
  }

  // 住所は書かない。期限のある鍵が付いていることがあるため。
  function logImageFailures(
    where: string,
    failures: readonly WorkItemImageFailure[],
  ): void {
    if (failures.length === 0) return;
    const reasons = failures.map(({ reason, count }) => `${reason} ${count}`);
    deps.log(
      `Did not take some images of the Issue ${where}: ${reasons.join(", ")}`,
    );
  }

  const labelKey = (repository: string, label: string) =>
    `label|${repository}|${label}`;

  async function createLabel(repository: string, label: string): Promise<void> {
    const created = await deps.github.createLabel(repository, label);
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
    const { products, unreadable } = deps.products.listIntakeProducts();
    for (const product of unreadable) {
      note(
        `product|${product.id}`,
        `Skipped a product for the Issues: ${product.reason}`,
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
    const readImages = deps.startImageRound();
    for (const [index, route] of routes.entries()) {
      try {
        const result = await addFor(route, readImages);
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
