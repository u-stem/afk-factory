/**
 * 確認待ちの PR の、CI の失敗の文。画面、`afktory show`、人の出番の通知が、同じ文を使う。
 *
 * 文は、保存したコードから選ぶ決まった文だけである。CI のログの文も、エージェントの文も、チェックの名前も入れない。
 */

import type { CiRepair, PullRequestWait } from "@/shared/api-types";
import { START_BLOCKED_TEXTS } from "@/shared/start-blocked-text";

type State = CiRepair["state"];
type Cause = NonNullable<CiRepair["cause"]>;
type Reason = NonNullable<CiRepair["reason"]>;

/** 人の出番の題と、詳細の知らせの題。 */
const CI_FAILED_TITLE = "PR の CI が失敗しています";

/** 一覧の行で、ファクトリーが CI の失敗を扱っていることを言う文。原因を調べる間も、流し直し(人によるものも含む)の結果を待つ間も、同じ文である。 */
export const CI_REPAIRING_ROW_TEXT = "失敗した CI に対応しています";

/** 一覧の行の、人の番になった CI の失敗を持つ PR の、番号の後ろに添える文(`PR #34 · CI が落ちています`)。原因は、詳細と通知が言う。 */
export const CI_FAILED_ROW_TEXT = "CI が失敗しています";

// 知らせの題と、履歴の行の頭に書く、失敗の今の様子。値を足したときの漏れは、型が断る。
const STATE_TEXTS = {
  detected: CI_FAILED_TITLE,
  rerun: "失敗した CI を再実行しています",
  fixing: "CI の失敗を直しています",
  pushed: "CI の失敗を直して push しました",
  recovered: "失敗した CI は、その後に通りました",
  gave_up: CI_FAILED_TITLE,
  superseded: "CI が失敗した後に、PR の先頭が替わりました",
} as const satisfies Record<State, string>;

const CAUSE_TEXTS = {
  pull_request: "この PR の変更が原因です",
  base_combination: "既定のブランチの新しい変更との組み合わせが原因です",
  unrelated: "この PR の変更とは関わらない失敗です",
  undecided: "原因を決められませんでした",
} as const satisfies Record<Cause, string>;

// 直し始めない理由と、直さないと決めた理由。文末の句点は付けない。
// 原因を言えば足りる理由は null にする。
// 後で解けうる人の番の理由は、過去のこととして書く。解けた後も、原因を書くまで残るため。
const REASON_TEXTS = {
  setup_item: "初期設定の PR なので、ファクトリーは原因を調べません",
  auto_run_off: "自動進行が無効だったので、まだ原因を調べていません",
  base_not_default:
    "取り込み先が既定のブランチだと確認できないので、原因を調べません",
  head_unverified:
    "先頭がファクトリーの push したコミットだと確認できないので、原因を調べません",
  review_state_unsafe:
    "承認済みか自動マージの PR かを確認できないので、原因を調べません",
  ci_fix_limit:
    "人の依頼を挟まない CI の修正が上限まで続いたので、原因を調べません",
  limit_reached: "人の依頼を挟まない修正が上限まで続いたので、原因を調べません",
  findings_not_fixed:
    "レビューの指摘が直されないまま残っているので、原因を調べません",
  review_unsent:
    "GitHub に送っていないレビューが残っていたので、まだ原因を調べていません",
  review_needs_person:
    "あなたの操作を待つレビューがあったので、まだ原因を調べていません",
  conflict_needs_person:
    "自動では解消されない PR の衝突があったので、まだ原因を調べていません",
  state_unreadable:
    "確認に使う記録を読めなかったので、まだ原因を調べていません",
  not_logged_in:
    "エージェントにログインできなかったので、まだ原因を調べていません",
  review_pending: "PR のレビューの指摘の扱いが決まったら、原因を調べます",
  request_queued: "並んでいる修正依頼が終わるのを待っています",
  conflicting: "PR の衝突が解消されたら、原因を調べます",
  usage_limited: "利用の上限が解除されたら、原因を調べます",
  usage_threshold: "使用率が下がったら、原因を調べます",
  held: "ファクトリーの更新が終わったら、原因を調べます",
  update_pending: "ファクトリーの更新が終わったら、原因を調べます",
  materials_unreadable: "原因を調べるためのログか差分を読めませんでした",
  cause_undecided: null,
  diagnosis_failed: "原因を調べるエージェントが答えを出せませんでした",
  repair_unsupported: null,
  fix_withdrawn: "CI の修正の依頼が、始まる前に取り消されました",
  fix_not_pushed:
    "ファクトリーが CI の修正を始めましたが、何も push せずに終わりました",
  rerun_failed:
    "PR と関わらない失敗とみて CI を一度再実行しましたが、また失敗しました",
  rerun_refused:
    "PR と関わらない失敗ですが、GitHub が CI の再実行を受け付けませんでした",
  rerun_missing:
    "PR と関わらない失敗とみて CI の再実行を依頼しましたが、開始を確認できませんでした",
  rerun_unavailable:
    "PR と関わらない失敗ですが、再実行するジョブを確認できませんでした",
} as const satisfies Record<Reason, string | null>;

const LOOKING_TEXT = "原因を調べています";
const ADVICE_TEXT =
  "GitHub で CI の結果を確認し、修正を依頼するか、CI を再実行してください";
// 下の表で、修正か CI の再実行を勧める理由が共有する文。
const HOLD_FIX_ADVICE_TEXT =
  `修正も CI の再実行も進んでいなければ、${ADVICE_TEXT}` as const;
// 直し始めずに人に知らせた失敗(`detected`)で、人が次にすること。文末の句点は付けない。
// 理由が解けた後も、原因を書くまで残り、頼んだ修正か CI の再実行が進む間も出る。済ませた人に求めないよう、「まだなら」の条件を付けて言う。
// 待てばファクトリーが進める理由と、直さないと決めた理由(`gave_up` の文が言う)は null にする。どの理由が人の番かは、サーバーの `ciRepairActor` が決め、揃うことをテストが確かめる。
const HOLD_ADVICE_TEXTS = {
  // 初期設定のタスクには、修正依頼を出せない(`judgeChangeRequest`)。
  setup_item:
    "CI の再実行が進んでいなければ、GitHub で CI の結果を確認し、PR のブランチを直して push するか、CI を再実行してください",
  auto_run_off:
    "自動進行が無効のままで修正も進んでいなければ、自動進行を有効にするか、修正を依頼してください",
  base_not_default: HOLD_FIX_ADVICE_TEXT,
  head_unverified: HOLD_FIX_ADVICE_TEXT,
  review_state_unsafe: HOLD_FIX_ADVICE_TEXT,
  ci_fix_limit: HOLD_FIX_ADVICE_TEXT,
  limit_reached: HOLD_FIX_ADVICE_TEXT,
  findings_not_fixed: HOLD_FIX_ADVICE_TEXT,
  review_unsent:
    "そのレビューが GitHub に残っていれば、送信するか破棄してください",
  review_needs_person:
    "まだ操作を待っていれば、レビューのタスクを開いて操作してください",
  conflict_needs_person:
    "自動では解消されない衝突が残っていれば、解消してください",
  state_unreadable: HOLD_FIX_ADVICE_TEXT,
  not_logged_in: `まだログインしていなければ、${START_BLOCKED_TEXTS.not_logged_in}`,
  review_pending: null,
  request_queued: null,
  conflicting: null,
  usage_limited: null,
  usage_threshold: null,
  held: null,
  update_pending: null,
  materials_unreadable: null,
  cause_undecided: null,
  diagnosis_failed: null,
  repair_unsupported: null,
  fix_withdrawn: null,
  fix_not_pushed: null,
  rerun_failed: null,
  rerun_refused: null,
  rerun_missing: null,
  rerun_unavailable: null,
} as const satisfies Record<Reason, string | null>;
// 人に渡した後に、CI が動き直した間、`ADVICE_TEXT` の代わりに言う文。
const RUNNING_AGAIN_TEXT = "CI が動き直したので、結果を待っています";
// 流し直しを断られたときに、`ADVICE_TEXT` の後に続ける文。断られた理由は記録しないので、権限の不足とは言い切らない。
const REFUSED_ADVICE_TEXT =
  "gh のログインに、Actions への書き込みの権限があるかも確認してください";
const RERUN_TEXT = "ファクトリーが CI を一度再実行しました";

// 組み合わせが原因の失敗を、直している間と、直した後に、原因に続ける文。
// 直している間(`fixing`)は、修正の依頼が始まるのを待つ間と、取り込めずにほかの依頼だけを直す間も含むので、取り込んだとは言わない。
const MERGING_TEXT =
  "この失敗を直すときは、ファクトリーが既定のブランチも取り込みます";
const MERGED_TEXT = "ファクトリーが既定のブランチを取り込んで直しました";
// ほかの依頼と一緒の実行が、CI の修正だけを見送って push したときの文。
// 既定のブランチの取り込みも push したことがあるが、失敗の記録からは分からないので、「だけ」とは言わない。取り込んだことは、回に添える行が言う。
const FIX_DECLINED_TEXT =
  "ファクトリーは CI の修正を見送り、一緒に依頼されたほかの変更を push しました";

// 修正の結果を言う理由。理由の文が原因を言わないので、原因に続けて出す。終わった失敗でも出す。
const FIX_RESULTS: readonly (Reason | null)[] = [
  "fix_withdrawn",
  "fix_not_pushed",
];

// 流し直しの結果を言う理由。理由の文が原因も言う。どの状態でも、流し直したことの代わりに、この理由の文を出す。
const RERUN_RESULTS: readonly (Reason | null)[] = [
  "rerun_failed",
  "rerun_refused",
  "rerun_missing",
];

// 原因と理由から、文を1つ選ぶ。理由の文があれば、それを先に使う。知らない値(新しいサーバーなど)では、どちらも言わない。
function whyText({
  cause,
  reason,
}: Pick<CiRepair, "cause" | "reason">): string | null {
  const byReason =
    reason !== null && Object.hasOwn(REASON_TEXTS, reason)
      ? REASON_TEXTS[reason]
      : null;
  if (byReason !== null) return byReason;
  return cause !== null && Object.hasOwn(CAUSE_TEXTS, cause)
    ? CAUSE_TEXTS[cause]
    : null;
}

/**
 * 人の出番(`pull_request_ci_failed`)の題を決める。
 *
 * @param failure 失敗の原因と理由。
 */
export function ciFailedAttentionTitle(
  failure: Pick<CiRepair, "cause" | "reason">,
): string {
  const why = whyText(failure);
  return why === null ? CI_FAILED_TITLE : `${CI_FAILED_TITLE}。${why}`;
}

/** 詳細の、CI の失敗の知らせ。 */
export type CiRepairNotice = {
  readonly title: string;
  readonly detail: string;
  /** 今の先頭より前の失敗。新しい順。`head` は先頭のコミットの短い SHA。 */
  readonly earlier: readonly { readonly head: string; readonly text: string }[];
};

// 失敗1つの、原因と、したことと、次にすること。
function detailOf(repair: CiRepair, runsAgain = false): string {
  const why = whyText(repair);
  if (repair.state === "detected") {
    return `${why ?? LOOKING_TEXT}。${rerunSentence(repair)}${holdAdviceSentence(repair)}`;
  }
  if (repair.state !== "gave_up") return doneSentences(repair);
  if (runsAgain) return `${doneSentences(repair)}${RUNNING_AGAIN_TEXT}。`;
  const told = FIX_RESULTS.includes(repair.reason)
    ? doneSentences(repair)
    : why === null
      ? ""
      : `${why}。${rerunSentence(repair)}`;
  return `${told}${ADVICE_TEXT}。${
    repair.reason === "rerun_refused" ? `${REFUSED_ADVICE_TEXT}。` : ""
  }`;
}

// 直し始めない理由に、人が次にすること。待てば進むときと、知らない値(新しいサーバーなど)では、空にする。
function holdAdviceSentence({ reason }: CiRepair): string {
  const advice =
    reason !== null && Object.hasOwn(HOLD_ADVICE_TEXTS, reason)
      ? HOLD_ADVICE_TEXTS[reason]
      : null;
  return advice === null ? "" : `${advice}。`;
}

// 原因と、ファクトリーがしたことと、その結果。
function doneSentences(repair: CiRepair): string {
  if (RERUN_RESULTS.includes(repair.reason)) return `${whyText(repair)}。`;
  const fix = fixText(repair);
  return [
    causeSentence(repair),
    rerunSentence(repair),
    fix === null ? "" : `${fix}。`,
  ].join("");
}

// ファクトリーが流し直したこと。流し直している間は題が、結果を言う理由があればその文が言うので、空にする。
function rerunSentence({ rerun, state, reason }: CiRepair): string {
  return rerun && state !== "rerun" && !RERUN_RESULTS.includes(reason)
    ? `${RERUN_TEXT}。`
    : "";
}

// 修正について、題が言わないこと。なければ null。
function fixText(repair: CiRepair): string | null {
  const { state, cause, reason } = repair;
  if (FIX_RESULTS.includes(reason)) return whyText(repair);
  const fixable = cause === "pull_request" || cause === "base_combination";
  // 直すと決めた失敗が、理由なしに先頭の替わりで終わるのは、修正の実行が、CI の修正だけを見送って push したときだけである(`judgeCiFix`)。
  if (state === "superseded" && fixable && reason === null) {
    return FIX_DECLINED_TEXT;
  }
  if (cause !== "base_combination") return null;
  if (state === "fixing") return MERGING_TEXT;
  return state === "pushed" ? MERGED_TEXT : null;
}

// 終わった失敗と、直している失敗の、原因の文。始めなかった理由は、もう当てはまらないので、言わない。
// 流し直すのは、原因を調べた失敗だけである。流し直した記録があって原因がないのは、また失敗して原因を消したときなので、調べていない範囲を言う。
function causeSentence({ cause, rerun }: CiRepair): string {
  if (cause !== null) return `${CAUSE_TEXTS[cause]}。`;
  return rerun
    ? "また失敗した後の原因は調べていません。"
    : "原因は調べていません。";
}

/**
 * 詳細の、CI の失敗の知らせを決める。画面と `afktory show` が使う。
 *
 * @param item 詳細のタスク。`ciRepairs` は、PR の失敗の新しい順。`pullRequestWait` は、人に渡した失敗の CI が、動き直しているかを見分けるのに使う。
 * @returns いちばん新しい失敗の知らせと、前の失敗の履歴。失敗がなければ undefined。
 */
export function ciRepairNotice(item: {
  readonly ciRepairs: readonly CiRepair[];
  readonly pullRequestWait?: Pick<PullRequestWait, "reason"> | null;
}): CiRepairNotice | undefined {
  const [latest, ...earlier] = item.ciRepairs;
  if (latest === undefined) return undefined;
  const runsAgain = item.pullRequestWait?.reason === "ci_repairing";
  return {
    title: STATE_TEXTS[latest.state],
    detail: `先頭のコミットは ${shortSha(latest)} です。${detailOf(latest, runsAgain)}`,
    earlier: earlier.map((repair) => ({
      head: shortSha(repair),
      text: `${STATE_TEXTS[repair.state]}。${detailOf(repair)}`,
    })),
  };
}

function shortSha({ headSha }: CiRepair): string {
  return headSha.slice(0, 7);
}
