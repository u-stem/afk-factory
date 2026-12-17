import { isOneOf } from "@/server/domain/is-one-of";
import {
  type IssueRoute,
  isViewer,
  judgeByLabels,
  type LabeledEvent,
  type LabelTrust,
  type LabelVerdict,
  newestLabeledEvent,
} from "@/server/domain/issue-intake";

/**
 * PR を作業項目にしなかった理由。`github_pull_requests.decline_reason` に、この値で書く。
 *
 * - `label_missing`: 読んだ PR に、探したラベルが付いていなかった
 * - `unverifiable`: 確かめに要る情報が、読めなかったか、足りなかった
 *   - ラベルを付けた人が分からない、付けた出来事がない、PR の形が読めない
 *   - 付けた後に、ラベルの名前や色や説明を変えた(ラベルの出来事が、今のラベルを指すとは限らない)
 * - `labeled_by_other`: ラベルを付けたのが、ログインしているユーザーではない
 * - `not_open`: PR が開いていない(閉じたか、マージした)
 *
 * Issue と違い、タイトルと本文の編集と長さの理由を持たない。PR の本文を、作業項目に写さないため。
 */
const PULL_REQUEST_DECLINE_REASONS = [
  "label_missing",
  "unverifiable",
  "labeled_by_other",
  "not_open",
] as const;

export type PullRequestDeclineReason =
  (typeof PULL_REQUEST_DECLINE_REASONS)[number];

/**
 * 値が `PullRequestDeclineReason` かを答える。DB の理由の列は検査しないので、読み戻すときに使う。
 *
 * @param value DB から読んだ文字列。
 */
export function isPullRequestDeclineReason(
  value: string,
): value is PullRequestDeclineReason {
  return isOneOf(PULL_REQUEST_DECLINE_REASONS, value);
}

/** PR の状態。`merged` は、マージして閉じた。 */
export type PullRequestState = "open" | "closed" | "merged";

/**
 * GitHub から読めた PR。確かめと足す作業項目に要る値を、1回の問い合わせの答えのまま持つ。
 *
 * ラベルを付けた出来事は、新しいほうの100件だけを読む。確かめるラベルの出来事が、その中になければ、確かめられないものとして断る。
 * PR を書いた人と、フォークかは、持たない。レビューの方式は、着手の準備で読み直して決めるため(`judgeReviewMode`)。
 */
export type GithubPullRequest = {
  readonly readable: true;
  /** PR の ID(GraphQL のノードの ID)。 */
  readonly id: string;
  readonly number: number;
  readonly url: string;
  readonly state: PullRequestState;
  /** PR の先頭のコミット。ラベルを付けた(同意した)ときの先頭として、記録する。 */
  readonly headSha: string;
  /** PR に付いているラベルの名前。 */
  readonly labels: readonly string[];
  /** ラベルを付けた出来事。古い順に並べる。 */
  readonly events: readonly LabeledEvent[];
};

/** 形が読めなかった PR。足さず、確かめられないものとして断る。 */
export type UnreadablePullRequest = {
  readonly readable: false;
  readonly id: string;
  readonly number: number;
  readonly url: string;
};

/**
 * PR のラベルを付けた人を、信頼してよいかを決める。
 *
 * ラベルを付けた人は、PR を見て、レビューを頼むと決めた人である。次の条件を、すべて満たすときだけ信頼する。
 * 1. PR が開いている。問い合わせの絞り込みは信じず、答えを確かめ直す
 * 2. PR に、探すラベルが付いている
 * 3. 探すラベルを付けた出来事が、読んだ出来事の中にある。なければ、それより古いか、出来事がない
 * 4. その出来事の後に、ラベルの名前、色、説明が変わっていない。変わっていれば、出来事が指すラベルが、付けたときと同じとは限らない
 * 5. その出来事を起こしたのが、ログインしているユーザーである。Bot、アプリ、ほかのユーザー、行為者がない出来事は信頼しない
 * Issue と違い、本文の編集を確かめない。PR の本文を、作業項目にも、エージェントへの指示にも写さないため。
 *
 * @param pullRequest 読めた PR。
 * @param viewerId ログインしているユーザーの ID(GraphQL のノードの ID)。
 * @param label 探すラベルの名前。
 * @returns 信頼するなら、確かめたラベルの出来事の時刻を。しないなら、理由を返す。
 */
export function judgePullRequestTrust(
  pullRequest: GithubPullRequest,
  viewerId: string,
  label: string,
): LabelTrust<PullRequestDeclineReason> {
  const declined = (
    reason: PullRequestDeclineReason,
    labeledAt: Date | null,
    byViewer: boolean,
  ): LabelTrust<PullRequestDeclineReason> => ({
    trusted: false,
    reason,
    labeledAt,
    byViewer,
  });
  if (pullRequest.state !== "open") return declined("not_open", null, false);
  if (
    !pullRequest.labels.some(
      (name) => name.toLowerCase() === label.toLowerCase(),
    )
  ) {
    return declined("label_missing", null, false);
  }
  const labeled = newestLabeledEvent(pullRequest, label);
  if (labeled === undefined) return declined("unverifiable", null, false);
  const labeledAt = labeled.at;
  // 出来事は、今のラベルを指す。ラベルを付けた後に変えたなら、付けたときのラベルと同じとは限らない。
  if (labeled.labelUpdatedAt.getTime() > labeledAt.getTime()) {
    return declined("unverifiable", labeledAt, false);
  }
  if (labeled.actor === null) return declined("unverifiable", labeledAt, false);
  if (!isViewer(labeled.actor, viewerId)) {
    return declined("labeled_by_other", labeledAt, false);
  }
  return { trusted: true, labeledAt };
}

/**
 * PR を足してよいかと行き先の答え。
 * 足すときは、`trustedLabeledAt` を持つ。信頼できたラベル(ログインしているユーザーが付けたもの)だけのうち、一番新しい出来事の時刻である。
 */
export type PullRequestVerdict =
  | (Extract<
      LabelVerdict<PullRequestDeclineReason>,
      { readonly accepted: true }
    > & { readonly trustedLabeledAt: Date })
  | Extract<
      LabelVerdict<PullRequestDeclineReason>,
      { readonly accepted: false }
    >;

/**
 * PR を足してよいかと、足すときの行き先を、PR ごとに決める。
 *
 * 決め方は Issue と同じである(`judgeIssue`)。付いている組のラベルごとに、信頼してよいかを確かめ(`judgePullRequestTrust`)、
 * 信頼できたラベルが1つでもあれば足す。行き先は、信頼できたラベルを使うプロダクトが1つならそのプロダクト、2つ以上なら未定にする。
 *
 * @param pullRequest 読めた PR。
 * @param viewerId ログインしているユーザーの ID(GraphQL のノードの ID)。
 * @param route 読んだ組。
 */
export function judgePullRequest(
  pullRequest: GithubPullRequest,
  viewerId: string,
  route: IssueRoute,
): PullRequestVerdict {
  const trustedTimes: Date[] = [];
  const verdict = judgeByLabels(
    pullRequest,
    route,
    (label) => {
      const trust = judgePullRequestTrust(pullRequest, viewerId, label);
      if (trust.trusted) trustedTimes.push(trust.labeledAt);
      return trust;
    },
    "label_missing",
  );
  if (!verdict.accepted) return verdict;
  // 同意の時刻は、信頼できたラベルだけで決める。ほかの人のラベルの時刻は、数えない(`verdict.labeledAt` は数える)。
  const trustedLabeledAt = trustedTimes.reduce((newest, time) =>
    time.getTime() > newest.getTime() ? time : newest,
  );
  return { ...verdict, trustedLabeledAt };
}

/**
 * レビューの項目のタイトルを作る。
 *
 * `owner/name#番号 のレビュー` の形にする。PR の題は写さない。PR の題は、PR を書いた人が決める文で、見えない文字や長さを含みうるため。
 * 項目のタイトルを、ファクトリーが決めた文だけにすれば、エージェントへの指示や画面に、PR の文が混ざらない。
 *
 * @param pullRequest 場所。`repository` は、GitHub が返したリポジトリの正式な表記。
 */
export function reviewTitle(pullRequest: {
  readonly repository: string;
  readonly number: number;
}): string {
  return `${pullRequest.repository}#${pullRequest.number} のレビュー`;
}
