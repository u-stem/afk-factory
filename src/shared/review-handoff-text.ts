import type { Run } from "@/shared/api-types";
import { workItemRef } from "@/shared/work-item-ref";

/** 省いて完了にした再レビューを、人が始めるボタンの名前。`afktory show` の案内も同じ語で始める。 */
export const REREVIEW_ASK_LABEL = "もう一度レビューする";

/** レビューの実行の、指摘を元のタスクの修正に渡す判断。API の実行の `handoff` である。 */
export type ReviewHandoffView = NonNullable<Run["handoff"]>;

// ほかの人の文が混ざりうるので渡さなかったときに、次にすることを伝える文。付け直すと、最初から確かめるレビューが始まり、その指摘は渡せる。
const RELABEL_TEXT = "PR のラベルを付け直すと、もう一度レビューします";

// 渡さなかった理由ごとの文。件数と元のタスクの番号は、文の中に入れる。
// 渡す指摘がない理由(`no_findings`、`before_handoff`)は、文を持たない(null)。
// `minor_only` の文は、回数に触れない。前の決まりは、渡した回数が1の再レビューでも `minor_only` を記録していたため。
const REFUSAL_SENTENCES: Readonly<
  Record<
    Exclude<ReviewHandoffView["outcome"], "handed_off">,
    ((count: number, origin: number) => string) | null
  >
> = {
  no_findings: null,
  before_handoff: null,
  incomplete_report: (count) =>
    `指摘${count}件は最後まで終えたレビューのものではないので渡していません`,
  setting_off: (count) =>
    `指摘${count}件は「指摘の自動修正」が無効だったので渡していません`,
  review_closed: (count) =>
    `指摘${count}件はレビューが完了か中止になっていたので渡していません`,
  not_factory_pull_request: (count) =>
    `指摘${count}件はファクトリーが作った PR のレビューではないので渡していません`,
  origin_unverified: (count) =>
    `指摘${count}件は PR のリポジトリを GitHub の ID で確認できなかったので渡していません`,
  not_current_pull_request: (count, origin) =>
    `指摘${count}件は ${workItemRef(origin)} の今の PR のレビューではなかったので渡していません`,
  read_only_review: (count) =>
    `指摘${count}件は読むだけのレビューのものなので渡していません。${RELABEL_TEXT}`,
  untrusted_chain: (count) =>
    `指摘${count}件はほかの人の文が混ざっているおそれがあるので渡していません。${RELABEL_TEXT}`,
  post_discarded: (count) =>
    `指摘${count}件は下書きのレビューを破棄したので渡していません`,
  post_held: (count) =>
    `指摘${count}件はレビューの投稿を止めたので渡していません`,
  mention_found: (count) =>
    `指摘${count}件は通知の印が残る文を含むので渡していません`,
  local_path: (count) =>
    `指摘${count}件はこの Mac のパスかユーザー名を含むので渡していません`,
  leak_found: (count) => `指摘${count}件は秘密の値を含むので渡していません`,
  window_expired: (count) =>
    `指摘${count}件はレビューが終わってから3日を過ぎたので渡していません`,
  origin_not_in_review: (count, origin) =>
    `指摘${count}件は ${workItemRef(origin)} が完了か中止か失敗になったので渡していません`,
  pull_request_unreadable: (count) =>
    `指摘${count}件は PR を GitHub から読めなかったので渡していません`,
  pull_request_closed: (count) =>
    `指摘${count}件は PR が閉じられていたので渡していません`,
  label_missing: (count) =>
    `指摘${count}件は PR のラベルが外されていたので渡していません`,
  label_not_yours: (count) =>
    `指摘${count}件は PR のラベルを付けたのが利用者でなかったので渡していません`,
  head_moved: (count) =>
    `指摘${count}件は PR の先頭がレビューしたコミットから動いていたので渡していません`,
  head_unknown: (count) =>
    `指摘${count}件はファクトリーが最後に push したコミットの記録がなかったので渡していません`,
  minor_only: (count) =>
    `指摘${count}件は再レビューに MUST の指摘がないので、修正には渡さず確認を待っています`,
  questions_only: (count) =>
    `指摘${count}件は再レビューに質問しかないので、修正には渡さず確認を待っています`,
  limit_reached: (count) =>
    `この PR の自動の修正は上限に達したので残りの指摘${count}件は渡していません`,
};

/** レビューの実行の、渡した指摘を直す修正が push した後の、再レビューの状態。API の実行の `fixRereview` である。 */
export type FixRereviewView = NonNullable<Run["fixRereview"]>;

// 修正の後の再レビューを始めなかった理由ごとの、理由の句。「ので」の前までを書く。元のタスクの番号は、句の中に入れる。
// 機能の前に渡した指摘(`before_fix_rereview`)は、句を持たない(null)。
const FIX_REREVIEW_REASONS: Readonly<
  Record<
    Exclude<FixRereviewView["outcome"], "pending" | "started" | "nits_fixed">,
    ((origin: number) => string) | null
  >
> = {
  before_fix_rereview: null,
  setting_off: () => "「指摘の自動修正」が無効だった",
  review_closed: () => "レビューが完了か中止になっていた",
  review_superseded: () => "このレビューより新しいレビューがある",
  origin_ended: (origin) => `${workItemRef(origin)} が完了か中止か失敗になった`,
  window_expired: () => "修正が終わってから3日を過ぎた",
  pull_request_unreadable: () => "PR を GitHub から読めなかった",
  pull_request_closed: () => "PR が閉じられていた",
  label_missing: () => "PR のラベルが外されていた",
  label_not_yours: () => "PR のラベルを付けたのが利用者でなかった",
  head_moved: () => "PR の先頭が修正の push したコミットから動いていた",
  approved: () => "PR が承認済みだった",
  auto_merge: () => "PR に自動マージが設定されていた",
};

// 決めずに待っている理由ごとの、「までもう一度レビューするのを待っています」の前に置く句。
const FIX_REREVIEW_WAITS: Readonly<
  Record<NonNullable<FixRereviewView["waiting"]>, string>
> = {
  label_unverified: "ラベルを付けた人を確認できる",
  state_unreadable: "PR の承認と自動マージを読める",
};

// 修正の後の再レビューの状態を、1つの文にする。書くことがなければ null。
function fixRereviewSentence(
  fixRereview: FixRereviewView,
  origin: { readonly number: number },
): string | null {
  switch (fixRereview.outcome) {
    case "started":
      return "修正の後にもう一度レビューを始めました";
    case "nits_fixed":
      return "軽い直しだけだったので修正の後の再レビューは省きました";
    case "pending":
      if (fixRereview.reviewOff) {
        return "修正が push されましたが、「PR のレビュー」が無効なのでもう一度レビューしていません";
      }
      return fixRereview.waiting === null
        ? "修正が push されました。もう一度レビューするのを待っています"
        : `修正が push されました。${FIX_REREVIEW_WAITS[fixRereview.waiting]}までもう一度レビューするのを待っています`;
    default: {
      const reason = FIX_REREVIEW_REASONS[fixRereview.outcome]?.(origin.number);
      return reason === undefined
        ? null
        : `${reason}ので修正の後の再レビューは始めていません`;
    }
  }
}

// 指摘を渡したかの文。渡したときは件数と元のタスク、渡さなかったときは記録した理由。書くことがなければ null。
// コードを動かさずに止まったレビューの指摘を渡したときは、止まったことを先に書く。
function handoffSentence(
  handoff: ReviewHandoffView,
  origin: { readonly number: number },
  stopped: boolean,
): string | null {
  if (handoff.outcome === "handed_off") {
    const handed = `指摘${handoff.findingCount}件を ${workItemRef(origin.number)} の修正に渡しました`;
    return stopped
      ? `レビューはコードを動かさずに止まりましたが、${handed}`
      : handed;
  }
  if (handoff.findingCount === 0) return null;
  return (
    REFUSAL_SENTENCES[handoff.outcome]?.(handoff.findingCount, origin.number) ??
    null
  );
}

/**
 * レビューの実行の下に出す、指摘を元のタスクに渡したかの1行を決める。
 *
 * 渡したときは「指摘3件を #18 の修正に渡しました」、渡さなかったときは、記録した理由を1文で書く。
 * 指摘がなかったレビューと、指摘を渡す機能の前のレビューは、書くことがないので、行を出さない。
 * ただし、渡した指摘を直す修正の後の再レビュー(`afterFix`)に指摘がなかったときは、「修正の後の再レビューで指摘はありませんでした」と書く。指摘を直す流れが、ここで終わるため。
 * コードを動かさずに止まったレビュー(`stopped`)の指摘を渡したときは、「レビューはコードを動かさずに止まりましたが、指摘3件を #18 の修正に渡しました」と書く。
 * 渡した指摘を直す修正が push した後の、再レビューの状態(`fixRereview`)があれば、「。」を挟んで、同じ行に続ける。
 * ファクトリーが作った PR のレビューだけが、元のタスクを持つ。持たないレビューには、呼ぶ側が、この行を出さない。
 *
 * @param handoff 実行の `handoff`。判断していない実行は null。
 * @param origin 元のタスクの番号。
 * @param rereview `fixRereview` は、実行の `fixRereview`。`afterFix` は、この実行が、修正の後の再レビューか。`stopped` は、報告の `outcome` が `stopped` か。省くと、どれもない。
 * @returns 1行の文。出さないときは null。
 */
export function reviewHandoffLine(
  handoff: ReviewHandoffView | null,
  origin: { readonly number: number },
  rereview: {
    readonly fixRereview?: FixRereviewView | null | undefined;
    readonly afterFix?: boolean | undefined;
    readonly stopped?: boolean | undefined;
  } = {},
): string | null {
  if (handoff === null) return null;
  const main =
    rereview.afterFix === true && handoff.outcome === "no_findings"
      ? "修正の後の再レビューで指摘はありませんでした"
      : handoffSentence(handoff, origin, rereview.stopped === true);
  const follow =
    rereview.fixRereview == null
      ? null
      : fixRereviewSentence(rereview.fixRereview, origin);
  const sentences = [main, follow].filter(
    (sentence): sentence is string => sentence !== null,
  );
  return sentences.length === 0 ? null : sentences.join("。");
}

/**
 * レビューの実行から、指摘を元のタスクに渡したかの1行を決める(`reviewHandoffLine`)。
 *
 * 画面と CLI が、実行の判断、修正の後の再レビューの状態、修正の後の再レビューか、コードを動かさずに止まったかを、同じ決まりで読むためにある。
 *
 * @param run 実行。報告(`reviewReport`)を読み戻せなければ null で、止まったとは書かない。
 * @param origin 元のタスクの番号。
 * @returns 1行の文。出さないときは null。
 */
export function runHandoffLine(
  run: {
    readonly handoff: ReviewHandoffView | null;
    readonly fixRereview: FixRereviewView | null;
    readonly reviewPost: Pick<NonNullable<Run["reviewPost"]>, "trigger"> | null;
    readonly reviewReport: Pick<
      NonNullable<Run["reviewReport"]>,
      "outcome"
    > | null;
  },
  origin: { readonly number: number },
): string | null {
  return reviewHandoffLine(run.handoff, origin, {
    fixRereview: run.fixRereview,
    afterFix: run.reviewPost?.trigger === "fix",
    stopped: run.reviewReport?.outcome === "stopped",
  });
}
