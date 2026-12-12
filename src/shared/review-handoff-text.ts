import type { Run } from "@/shared/api-types";

/** レビューの実行の、指摘を元の項目の修正に渡す判断。API の実行の `handoff` である。 */
export type ReviewHandoffView = NonNullable<Run["handoff"]>;

// 渡さなかった理由ごとの文。件数と元の項目の番号は、文の中に入れる。
// 渡す指摘がない理由(`no_findings`、`before_handoff`)は、文を持たない(null)。
const REFUSAL_SENTENCES: Readonly<
  Record<
    Exclude<ReviewHandoffView["outcome"], "handed_off">,
    ((count: number, origin: number) => string) | null
  >
> = {
  no_findings: null,
  before_handoff: null,
  incomplete_report: (count) =>
    `指摘 ${count} 件は最後まで終えたレビューのものではないので渡していません`,
  setting_off: (count) =>
    `指摘 ${count} 件は「指摘の自動修正」が切れていたので渡していません`,
  review_closed: (count) =>
    `指摘 ${count} 件はレビューが完了か中止になっていたので渡していません`,
  not_factory_pull_request: (count) =>
    `指摘 ${count} 件はファクトリーが作った PR のレビューではないので渡していません`,
  origin_unverified: (count) =>
    `指摘 ${count} 件は PR のリポジトリを GitHub の ID で確かめられなかったので渡していません`,
  not_current_pull_request: (count, origin) =>
    `指摘 ${count} 件は #${origin} の今の PR のレビューではなかったので渡していません`,
  untrusted_chain: (count) =>
    `指摘 ${count} 件はコードを動かさないレビューか、ほかの人の返信を受けたレビューのものなので渡していません`,
  post_discarded: (count) =>
    `指摘 ${count} 件は下書きのレビューを捨てたので渡していません`,
  post_held: (count) =>
    `指摘 ${count} 件はレビューの投稿を止めたので渡していません`,
  mention_found: (count) =>
    `指摘 ${count} 件は通知の印が残る文を含むので渡していません`,
  local_path: (count) =>
    `指摘 ${count} 件はこの Mac のパスかユーザー名を含むので渡していません`,
  leak_found: (count) => `指摘 ${count} 件は秘密の値を含むので渡していません`,
  window_expired: (count) =>
    `指摘 ${count} 件はレビューが終わってから 3 日を過ぎたので渡していません`,
  origin_not_in_review: (count, origin) =>
    `指摘 ${count} 件は #${origin} が完了か中止か失敗になったので渡していません`,
  pull_request_unreadable: (count) =>
    `指摘 ${count} 件は PR を GitHub から読めなかったので渡していません`,
  pull_request_closed: (count) =>
    `指摘 ${count} 件は PR が閉じられていたので渡していません`,
  label_missing: (count) =>
    `指摘 ${count} 件は PR のラベルが外されていたので渡していません`,
  label_not_yours: (count) =>
    `指摘 ${count} 件は PR のラベルを付けたのが利用者でなかったので渡していません`,
  head_moved: (count) =>
    `指摘 ${count} 件は PR の先頭がレビューした版から動いていたので渡していません`,
  head_unknown: (count) =>
    `指摘 ${count} 件はファクトリーが最後に push したコミットの記録がなかったので渡していません`,
  limit_reached: (count) =>
    `この PR の自動の修正は上限に達したので、残りの指摘 ${count} 件は渡していません`,
};

/** レビューの実行の、渡した指摘を直す修正が push した後の、再レビューの状態。API の実行の `fixRereview` である。 */
export type FixRereviewView = NonNullable<Run["fixRereview"]>;

// 修正の後の再レビューを始めなかった理由ごとの文。元の項目の番号は、文の中に入れる。
// 機能の前に渡した指摘(`before_fix_rereview`)は、文を持たない(null)。
const FIX_REREVIEW_REFUSAL_SENTENCES: Readonly<
  Record<
    Exclude<FixRereviewView["outcome"], "pending" | "started">,
    ((origin: number) => string) | null
  >
> = {
  before_fix_rereview: null,
  setting_off: () =>
    "修正の後の再レビューは、「指摘の自動修正」が切れていたので始めていません",
  review_closed: () =>
    "修正の後の再レビューは、レビューが完了か中止になっていたので始めていません",
  review_superseded: () =>
    "修正の後の再レビューは、このレビューより新しいレビューがあるので始めていません",
  origin_ended: (origin) =>
    `修正の後の再レビューは、#${origin} が完了か中止か失敗になったので始めていません`,
  window_expired: () =>
    "修正の後の再レビューは、修正が終わってから 3 日を過ぎたので始めていません",
  pull_request_unreadable: () =>
    "修正の後の再レビューは、PR を GitHub から読めなかったので始めていません",
  pull_request_closed: () =>
    "修正の後の再レビューは、PR が閉じられていたので始めていません",
  label_missing: () =>
    "修正の後の再レビューは、PR のラベルが外されていたので始めていません",
  label_not_yours: () =>
    "修正の後の再レビューは、PR のラベルを付けたのが利用者でなかったので始めていません",
  head_moved: () =>
    "修正の後の再レビューは、PR の先頭が修正の push したコミットから動いていたので始めていません",
  approved: () => "修正の後の再レビューは、PR が承認済みなので始めていません",
  auto_merge: () =>
    "修正の後の再レビューは、PR に自動マージが設定されているので始めていません",
};

// 修正の後の再レビューの状態を、1つの文にする。書くことがなければ null。
function fixRereviewSentence(
  fixRereview: FixRereviewView,
  origin: { readonly number: number },
): string | null {
  switch (fixRereview.outcome) {
    case "started":
      return "修正の後に、もう一度レビューを始めました";
    case "pending":
      return fixRereview.reviewOff
        ? "修正が push されましたが、「PR のレビュー」が切れているのでもう一度レビューしていません"
        : "修正が push されました。もう一度レビューするのを待っています";
    default:
      return (
        FIX_REREVIEW_REFUSAL_SENTENCES[fixRereview.outcome]?.(origin.number) ??
        null
      );
  }
}

// 指摘を渡したかの文。渡したときは件数と元の項目、渡さなかったときは記録した理由。書くことがなければ null。
function handoffSentence(
  handoff: ReviewHandoffView,
  origin: { readonly number: number },
): string | null {
  if (handoff.outcome === "handed_off") {
    return `指摘 ${handoff.findingCount} 件を #${origin.number} の修正に渡しました`;
  }
  if (handoff.findingCount === 0) return null;
  return (
    REFUSAL_SENTENCES[handoff.outcome]?.(handoff.findingCount, origin.number) ??
    null
  );
}

/**
 * レビューの実行の下に出す、指摘を元の項目に渡したかの1行を決める。
 *
 * 渡したときは「指摘 3 件を #18 の修正に渡しました」、渡さなかったときは、記録した理由を1文で書く。
 * 指摘がなかったレビューと、指摘を渡す機能の前のレビューは、書くことがないので、行を出さない。
 * ただし、渡した指摘を直す修正の後の再レビュー(`afterFix`)に指摘がなかったときは、「修正の後の再レビューで、指摘はありませんでした」と書く。指摘を直す流れが、ここで終わるため。
 * 渡した指摘を直す修正が push した後の、再レビューの状態(`fixRereview`)があれば、「。」を挟んで、同じ行に続ける。
 * ファクトリーが作った PR のレビューだけが、元の項目を持つ。持たないレビューには、呼ぶ側が、この行を出さない。
 *
 * @param handoff 実行の `handoff`。判断していない実行は null。
 * @param origin 元の項目の番号。
 * @param rereview `fixRereview` は、実行の `fixRereview`。`afterFix` は、この実行が、修正の後の再レビューか。省くと、どちらもない。
 * @returns 1行の文。出さないときは null。
 */
export function reviewHandoffLine(
  handoff: ReviewHandoffView | null,
  origin: { readonly number: number },
  rereview: {
    readonly fixRereview?: FixRereviewView | null | undefined;
    readonly afterFix?: boolean | undefined;
  } = {},
): string | null {
  if (handoff === null) return null;
  const main =
    rereview.afterFix === true && handoff.outcome === "no_findings"
      ? "修正の後の再レビューで、指摘はありませんでした"
      : handoffSentence(handoff, origin);
  const follow =
    rereview.fixRereview == null
      ? null
      : fixRereviewSentence(rereview.fixRereview, origin);
  const sentences = [main, follow].filter(
    (sentence): sentence is string => sentence !== null,
  );
  return sentences.length === 0 ? null : sentences.join("。");
}
