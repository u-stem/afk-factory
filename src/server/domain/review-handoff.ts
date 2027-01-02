import { judgeChangeRequest } from "@/server/domain/change-request";
import type { FactorySettings } from "@/server/domain/factory-settings";
import { isOneOf } from "@/server/domain/is-one-of";
import { POST_WINDOW_MS } from "@/server/domain/post-attempt";
import type { PullRequestState } from "@/server/domain/pull-request-intake";
import {
  completedFindingCount,
  type ReviewReport,
} from "@/server/domain/pull-request-review";
import type { ReviewPostState } from "@/server/domain/review-post";
import {
  ENDED_ORIGIN_STATUSES,
  type WorkItemKind,
  type WorkItemStatus,
} from "@/server/domain/work-item";

/**
 * 指摘を渡さなかった理由。判断の記録(`review_handoffs.outcome`)に書き、画面が一行の文にする。
 *
 * - `no_findings`: 最後まで終えた決まった形の報告に、指摘がない(`completedFindingCount` が 0)
 * - `incomplete_report`: 決まった形の報告でない(決まった形にならなかった、読み戻せない)か、指摘がないとは言えない報告に、指摘が残っていない
 *   - 指摘がないとは言えない報告は、長さで省いた報告と、コードを動かさずに止まった(`stopped`)報告である
 *   - ファクトリーが作っていない PR の、止まった報告も、これである
 * - `setting_off`: 設定の「指摘の自動修正」が切れている
 * - `review_closed`: レビューのタスクが、完了か中止になった
 * - `not_factory_pull_request`: ファクトリーが作った PR でない
 * - `origin_unverified`: 元のタスクの PR が、レビューした PR と同じリポジトリのものだと、GitHub の ID で確かめられない
 * - `not_current_pull_request`: レビューした PR が、元のタスクの今の PR でないか、このレビューが、その PR のいちばん新しいレビューでない
 * - `read_only_review`: 読むだけの方式のレビューだった。結果に、ほかの人の文が混ざりうる
 * - `untrusted_chain`: 前のレビューからほかの人の文が混ざりうるか、このレビューがほかの人の返信を受けた。`read_only_review` を分ける前の記録では、読むだけの方式のレビューも含む
 * - `post_discarded`: 下書きで書いたレビューを、利用者が捨てた
 * - `post_held`: レビューの投稿を、関所が止めた(秘密の値、この Mac のパス、通知の印、読んだ場所)
 * - `mention_found`、`local_path`、`leak_found`: 「レビューの投稿」が切れていて、投稿の関所が走っていないので、渡す前に同じ関所にかけたところ、止める理由に当たった
 * - `window_expired`: レビューが終わってから、投稿と同じ期間(`POST_WINDOW_MS`)を過ぎた
 * - `origin_not_in_review`: 元のタスクが、修正依頼を受けられない終わりの状態(完了、中止、失敗)になった。実行中、一時停止、入力待ちなどの間は、判断せずに待つ
 * - `pull_request_unreadable`: GitHub が PR を返さない(見つからない、権限がない)
 * - `pull_request_closed`: PR が、閉じられたか、マージされた
 * - `label_missing`: レビューを頼んだラベルが、PR から外された
 * - `label_not_yours`: ラベルを付けたのが、利用者でないと確かめられた
 * - `head_moved`: PR の先頭が、レビューした版と違う
 * - `head_unknown`: ファクトリーが最後に push したコミットの記録がない
 * - `minor_only`: 指摘を渡した回が2回以上ある PR の再レビューの指摘に、`must` が1件もない(きっかけは問わない)。レビューのタスクは確認待ちのまま、人が決める
 * - `questions_only`: 指摘を渡した回が1回だけある PR の再レビューの指摘が、`q` だけである。問いへの答えは人が読むので、渡さない。レビューのタスクは確認待ちのまま、人が決める
 * - `limit_reached`: PR の自動の修正が、上限(設定の `findingFixLimit`)に達している
 * - `before_handoff`: 指摘を渡す機能の前に終えたか、前に始めたレビューである
 *
 * 次の場合は、理由を書かずに、次の回にもう一度判断する(`window_expired` までの間)。
 * - 投稿が片付いていない
 * - 元のタスクが、実行中、一時停止、入力待ちなどである
 * - 元のタスクに並んでいる依頼に、指摘の数だけの空きがない
 * - ラベルを付けた人を、確かめられない(利用者以外と確かめられたときは `label_not_yours`)
 * - 投稿の関所のうち、秘密の値の走査が、終えられなかった
 */
export const HANDOFF_REFUSALS = [
  "no_findings",
  "incomplete_report",
  "setting_off",
  "review_closed",
  "not_factory_pull_request",
  "origin_unverified",
  "not_current_pull_request",
  "read_only_review",
  "untrusted_chain",
  "post_discarded",
  "post_held",
  "mention_found",
  "local_path",
  "leak_found",
  "window_expired",
  "origin_not_in_review",
  "pull_request_unreadable",
  "pull_request_closed",
  "label_missing",
  "label_not_yours",
  "head_moved",
  "head_unknown",
  "minor_only",
  "questions_only",
  "limit_reached",
  "before_handoff",
] as const;

// 細かい指摘も渡す再レビューの前に、指摘を渡した回数。渡さずに終わった再レビューは数えないので、それを挟んでも、回数が1のままなら当たる。ラベルを付け直すと数え直すので(`findingFixRoundsBefore`)、ラベルを付け直した後に1回渡せば、その後の再レビューも、これに当たる。
const MINOR_HANDOFF_ROUNDS = 1;

/** 指摘を渡さなかった理由(`HANDOFF_REFUSALS`)。 */
export type HandoffRefusal = (typeof HANDOFF_REFUSALS)[number];

/**
 * 渡さなかった理由ごとの、理由の句。文の終わりの「。」は付けない。
 *
 * 監査の頼みの扱いの文と、GitHub に投稿するレビューの本文が使う。公開の PR にも載るので、タスクの番号やこの Mac の値は入れず、「元のタスク」のような、PR だけを読む人に通じない言葉も使わない。
 * 画面と CLI の文(`src/shared/review-handoff-text.ts`)は、同じ理由を別の形で持つ。層の決まりで、server は shared を import できず、共有できない。
 * 理由を足すときは、両方に足す(網羅は、型が確かめる)。
 */
export const HANDOFF_REFUSAL_REASONS: Readonly<Record<HandoffRefusal, string>> =
  {
    no_findings: "渡す指摘がないと記録した",
    incomplete_report: "最後まで終えたレビューの報告ではなかった",
    setting_off: "「指摘の自動修正」が無効だった",
    review_closed: "レビューのタスクが完了か中止になっていた",
    not_factory_pull_request: "ファクトリーが作った PR のレビューではなかった",
    origin_unverified: "PR のリポジトリを GitHub の ID で確認できなかった",
    not_current_pull_request:
      "この PR を作ったタスクの、今の PR のいちばん新しいレビューではなかった",
    read_only_review: "コードを動かさず、読むだけのレビューだった",
    untrusted_chain: "ほかの人の文が混ざっているおそれがあった",
    post_discarded: "下書きのレビューを人が破棄した",
    post_held: "レビューの投稿を関所が止めた",
    mention_found: "通知の印が残る文を含んでいた",
    local_path: "この Mac のパスか名前を含んでいた",
    leak_found: "秘密の値を含んでいた",
    window_expired: "レビューが終わってから期間を過ぎた",
    origin_not_in_review: "この PR を作ったタスクが完了か中止か失敗になった",
    pull_request_unreadable: "PR を GitHub から読めなかった",
    pull_request_closed: "PR が閉じられていた",
    label_missing: "レビューを依頼したラベルが外されていた",
    label_not_yours: "ラベルを付けたのが利用者でなかった",
    head_moved: "PR の先頭がレビューしたコミットから動いていた",
    head_unknown: "ファクトリーが最後に push したコミットの記録がなかった",
    minor_only: "再レビューに must の指摘がなかった",
    questions_only: "再レビューに質問しかなかった",
    limit_reached: "この PR の自動の修正が上限に達していた",
    before_handoff: "指摘を渡す機能の前のレビューだった",
  };

/** 指摘を渡したか。渡したとき(`handed_off`)と、渡さなかった理由。 */
export type HandoffOutcome = "handed_off" | HandoffRefusal;

/**
 * 値が `HandoffOutcome` かを答える。DB の列は検査しないので、読み戻すときに使う。
 *
 * @param value DB から読んだ文字列。
 */
export function isHandoffOutcome(value: string): value is HandoffOutcome {
  return (
    value === "handed_off" ||
    HANDOFF_REFUSALS.some((refusal) => refusal === value)
  );
}

/**
 * レビューの投稿が、指摘を渡す判断を待たせるかを答える。
 *
 * 渡すかは、投稿が片付いてから決める。下書きで書いたレビューは、利用者が先に読むので、送るまで待つ。
 * - 送った(`posted`)ものは、投稿の関所を通っている(`passed`)
 * - 止めた(`held`)ものは、渡さない
 * - 送らなかった(`skipped`)ものと、書けなかった(`failed`)ものと、投稿の記録がなく、投稿が切れているものは、関所を通っていない(`unchecked`)。渡す前に、同じ関所にかける
 * - 書き込みの途中か、結果が分からないか、待っている投稿は、待つ。利用者が下書きを捨てたときは、渡さない
 * - あとからの投稿を頼んで、まだ記録がないレビューは、設定にかかわらず待つ。書いた後は、ふつうに書いたレビューと同じに扱う
 *
 * @param post 投稿の記録の状態。記録がなければ null。
 * @param postingOn 設定の「レビューの投稿」が入っているか。
 * @param requested あとからの投稿を頼んだ印があるか。
 * @returns 関所を通ったなら `passed`。通っていないなら `unchecked`。待つなら `waiting`。止めたなら `held`。捨てたなら `discarded`。
 */
export function postStandingForHandoff(
  post: ReviewPostState | null,
  postingOn: boolean,
  requested: boolean,
): "passed" | "unchecked" | "waiting" | "held" | "discarded" {
  if (post === null) return postingOn || requested ? "waiting" : "unchecked";
  switch (post) {
    case "posted":
      return "passed";
    case "held":
      return "held";
    case "skipped":
    case "failed":
      return "unchecked";
    case "discarded":
      return "discarded";
    case "waiting_pending_review":
    case "posting":
    case "posted_draft":
    case "unknown":
      return "waiting";
  }
}

/** 記録だけから決める、指摘を渡す判断の材料。GitHub は読まない。 */
export type HandoffRecordFacts = {
  readonly report: ReviewReport | null;
  readonly settings: Pick<
    FactorySettings,
    "reviewFindingFix" | "findingFixLimit"
  >;
  /** レビューのタスク(R)の状態。 */
  readonly reviewStatus: WorkItemStatus;
  /** レビューした PR を作ったタスク。結べなければ null。 */
  readonly origin: OriginFacts | null;
  /** レビューの連なりに、ほかの人の文が混ざらないと言えるか(`PreviousReview.trusted` と同じ決まり)。 */
  readonly trusted: boolean;
  /** 投稿の状態(`postStandingForHandoff`)。 */
  readonly post: ReturnType<typeof postStandingForHandoff>;
  /** レビューが終わってから、今までの時間(ミリ秒)。 */
  readonly ageMs: number;
  /** これまでに指摘を渡した回数(`findingFixRoundsBefore`)。 */
  readonly rounds: number;
  /** ファクトリーが、PR に最後に push したコミット。記録がなければ null。 */
  readonly lastPushedSha: string | null;
};

/** 元のタスク(O)についての材料。 */
type OriginFacts = {
  /** PR の GitHub の ID で、リポジトリを確かめられたか。 */
  readonly verified: boolean;
  /** レビューした PR が、元のタスクの今の PR で、このレビューが、その PR のいちばん新しいレビューか。 */
  readonly current: boolean;
  readonly status: WorkItemStatus;
  readonly kind: WorkItemKind;
};

/** 判断の結果。 */
export type HandoffVerdict =
  | { readonly kind: "refuse"; readonly reason: HandoffRefusal }
  /** まだ決められない。投稿や元のタスクが片付くのを待つ。何も書かない。 */
  | { readonly kind: "wait" }
  /**
   * 記録からは渡してよい。GitHub で PR を読んで、続きを確かめる。`report` は、渡す指摘を持つ報告。
   * `textGate` が真なら、投稿の関所を通っていないので、渡す前に同じ関所にかける。
   */
  | {
      readonly kind: "read_pull_request";
      readonly report: ReviewReport;
      readonly textGate: boolean;
    };

// 指摘の文を、元のタスクに渡してはいけない理由(`judgeHandoffFromRecords` の6と7)。
// ほかの人の文が混ざりうるか、投稿を人か関所が止めた文である。渡してよければ null。
function textRefusal(
  { trusted, post }: Pick<HandoffRecordFacts, "trusted" | "post">,
  { mode, readOnlyReason }: Pick<ReviewReport, "mode" | "readOnlyReason">,
): HandoffRefusal | null {
  if (!trusted) {
    // モデルのために読むだけだったことは、渡さない理由ではない。
    return mode === "read_only" && readOnlyReason !== "model_only_reads"
      ? "read_only_review"
      : "untrusted_chain";
  }
  if (post === "discarded") return "post_discarded";
  return post === "held" ? "post_held" : null;
}

/**
 * ファクトリーが作った PR のレビューの指摘を、元のタスクに渡すかを、保存した記録から決める。
 *
 * 次の順に確かめ、最初に外れたものを理由にする。理由は、判断の記録に残り、画面が出す。
 * 1. 報告が、決まった形で、指摘を持つ。長さで省いた報告と、コードを動かさずに止まった報告は、指摘が残っていれば持つと数え、残っていなければ、指摘がないとは言えない
 *     - 止まった報告の指摘は、ファクトリーが作った PR のレビューのときだけ渡す。ほかの PR の止まった報告は、ほかの確かめより先に、指摘がないとは言えないと断る
 *     - 止まった報告の指摘も、2から後の確かめは、最後まで終えた報告と同じに当てる
 * 2. 設定の「指摘の自動修正」が入っている
 * 3. レビューが終わってから、投稿と同じ期間(`POST_WINDOW_MS`)を過ぎていない
 * 4. レビューのタスクが、確認待ちである(完了と中止は渡さない)
 * 5. 元のタスクが結べて、PR の GitHub の ID で確かめられ、元のタスクの今の PR のいちばん新しいレビューである
 * 6. レビューの連なりが、信頼できる(`trusted`)
 * 7. 投稿が、止められても捨てられてもいない。書き込みの途中や下書きは待つ
 * 8. 元のタスクが、完了、中止、失敗の終わりでない
 * 9. ファクトリーが最後に push したコミットが、レビューした版である
 * 10. 指摘を渡した回が、すでにあるときは、報告の指摘の印が、渡す条件に合う。`must` が1件でもあれば、全件を渡す。1回目のレビューは、この確かめをしない。待っても変わらないので、元のタスクの状態を待つ前に断る。上限に達していても、先に当たるので、この理由になる
 *     - 渡した回が1回だけのとき(渡さなかった再レビューを挟んでもよい)は、`nits` か `imo` が1件でもあれば、`q` も含めて全件を渡す。`q` だけなら渡さない(`questions_only`)
 *     - 渡した回が2回以上のときは、`nits`、`imo`、`q` だけなら、渡さない(`minor_only`)
 * 11. 元のタスクが、修正依頼を受けられる状態になっている。実行中、一時停止、入力待ちなどの間は、待つ(`judgeChangeRequest`)
 * 12. PR の自動の修正が、上限(設定の `findingFixLimit`)に達していない
 * 「PR のレビュー」が切れている間は、この判断を流さない(呼ぶ側が止める)。
 *
 * @param facts 記録から読んだ材料。
 * @returns 渡さない理由か、待つか、PR を読んで続きを確かめるか。
 */
export function judgeHandoffFromRecords(
  facts: HandoffRecordFacts,
): HandoffVerdict {
  const { report, origin } = facts;
  if (report === null || report.unstructured) {
    return { kind: "refuse", reason: "incomplete_report" };
  }
  // 止まった報告は、件数を言えない(`completedFindingCount`)。指摘があれば、ファクトリーが作った PR のときだけ、最後まで終えた報告と同じに確かめる。ほかの PR の扱いは、止まった報告を渡さなかったときのままにする。
  if (
    report.outcome === "stopped" &&
    (report.findings.length === 0 || origin === null)
  ) {
    return { kind: "refuse", reason: "incomplete_report" };
  }
  if (report.findings.length === 0) {
    // 省いた報告は、指摘が空でも、指摘がないとは言えない(`completedFindingCount`)。
    return {
      kind: "refuse",
      reason:
        completedFindingCount(report) === 0
          ? "no_findings"
          : "incomplete_report",
    };
  }
  if (!facts.settings.reviewFindingFix) {
    return { kind: "refuse", reason: "setting_off" };
  }
  if (facts.ageMs > POST_WINDOW_MS) {
    return { kind: "refuse", reason: "window_expired" };
  }
  if (facts.reviewStatus !== "reported") {
    return { kind: "refuse", reason: "review_closed" };
  }
  if (origin === null) {
    return { kind: "refuse", reason: "not_factory_pull_request" };
  }
  if (!origin.verified) {
    return { kind: "refuse", reason: "origin_unverified" };
  }
  if (!origin.current) {
    return { kind: "refuse", reason: "not_current_pull_request" };
  }
  const unfit = textRefusal(facts, report);
  if (unfit !== null) return { kind: "refuse", reason: unfit };
  if (facts.post === "waiting") return { kind: "wait" };
  const acceptsRequests = judgeChangeRequest(origin).ok;
  // 確認待ちなのに受けないのは、依頼を受けない種別のタスクである。待っても受けない。
  if (
    !acceptsRequests &&
    (origin.status === "in_review" ||
      isOneOf(ENDED_ORIGIN_STATUSES, origin.status))
  ) {
    return { kind: "refuse", reason: "origin_not_in_review" };
  }
  // 元のタスクが実行中でも、先頭が動いたかは言える。動いていれば、待っても渡せない。
  if (facts.lastPushedSha === null) {
    return { kind: "refuse", reason: "head_unknown" };
  }
  if (facts.lastPushedSha !== report.headSha) {
    return { kind: "refuse", reason: "head_moved" };
  }
  // 指摘を渡した回がすでにあれば(再レビュー)、MUST がなければ、渡した回数が1の再レビューの NITS と IMO のほかは渡さない。きっかけは見ない。待っても報告と回数は変わらないので、元のタスクを待たずに断る。
  if (
    facts.rounds >= 1 &&
    report.findings.every((finding) => finding.label !== "must")
  ) {
    if (facts.rounds > MINOR_HANDOFF_ROUNDS) {
      return { kind: "refuse", reason: "minor_only" };
    }
    if (report.findings.every((finding) => finding.label === "q")) {
      return { kind: "refuse", reason: "questions_only" };
    }
  }
  if (!acceptsRequests) return { kind: "wait" };
  if (facts.rounds >= facts.settings.findingFixLimit) {
    return { kind: "refuse", reason: "limit_reached" };
  }
  return {
    kind: "read_pull_request",
    report,
    textGate: facts.post === "unchecked",
  };
}

/**
 * GitHub で読み直した PR から、指摘を渡してよいかを決める。
 *
 * PR が開いていて、レビューを頼んだラベルが今も付いていて、先頭がレビューした版のままであることを求める。
 *
 * ラベルを付けた人を確かめられないとき(`label_unverified`)は、利用者以外と確かめられたわけではないので、決めずに待つ(`wait`)。待つのは、`window_expired` までである。
 *
 * @param input `pullRequest` は読み直した PR(`state` は状態、`headSha` は先頭)。`label` は、ラベルを確かめた結果。`reviewedHeadSha` はレビューした先頭。
 * @returns 渡してよければ null。待つなら `wait`。渡さなければ理由。
 */
export function judgeHandoffFromPullRequest(input: {
  readonly pullRequest: {
    readonly state: PullRequestState;
    readonly headSha: string;
  } | null;
  readonly label:
    "trusted" | "label_missing" | "label_not_yours" | "label_unverified";
  readonly reviewedHeadSha: string;
}): HandoffRefusal | "wait" | null {
  if (input.pullRequest === null) return "pull_request_unreadable";
  if (input.pullRequest.state !== "open") return "pull_request_closed";
  if (input.label === "label_unverified") return "wait";
  if (input.label !== "trusted") return input.label;
  if (input.pullRequest.headSha !== input.reviewedHeadSha) return "head_moved";
  return null;
}
