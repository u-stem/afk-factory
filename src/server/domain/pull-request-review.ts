import { isCodexModel } from "@/server/domain/codex-model";
import {
  type ConsentedPush,
  isLinkedByPushes,
} from "@/server/domain/consented-push-chain";
import { isOneOf } from "@/server/domain/is-one-of";
import type { LaunchModel } from "@/server/domain/launch-model";
import {
  capCount,
  clip,
  fit,
  lines,
  oneLine,
  sizeOfText,
  type Tally,
  unescapeLineBreaks,
} from "@/server/domain/report-text";
import type { ReviewAspect } from "@/server/domain/review-aspect";

/**
 * PR から足した、終わっていないレビューのタスクの数の上限の既定。設定で変えられる(`count-limits.ts`)。
 *
 * 失敗したタスクは確認待ちに数えられないので、人の確認が追いつかない歯止めが効かない。
 * 積んだ数だけ、実行ごとの時間と金額の上限が使われるので、この数で入口の側から抑える。
 * 上限に達している間は、PR を断らず、見送る。次の回に、また足せるか確かめる。
 * 変えられるのは、画面からだけである。ラベルを付けた人は、上限を外せない。
 */
export const REVIEW_OPEN_ITEM_LIMIT = 10;

/**
 * ラベルを付けてから、ファクトリーが PR を読むまでに許す時間(ミリ秒)。
 *
 * 同意した先頭のコミットは、ラベルの後の最初の読み出しで見た先頭である。
 * その読み出しが、ラベルから、この時間より後なら、先頭が同意したものか分からないので、同意した先頭を持たせない。
 * 見張りの間隔(5分)の3倍である。付け直すと、また同意になる。
 */
export const REVIEW_CONSENT_WINDOW_MS = 15 * 60 * 1000;

/**
 * 同意した先頭のコミットを決める。
 *
 * @param headSha 読んだ PR の先頭。
 * @param labeledAt 信頼できたラベルの出来事の時刻。
 * @param now 読んだ時刻。
 * @returns 読むまでの時間が、許す時間(`REVIEW_CONSENT_WINDOW_MS`)以内なら先頭。超えたら null(読むだけにする)。
 */
export function consentedHead(
  headSha: string,
  labeledAt: Date,
  now: Date,
): string | null {
  return now.getTime() - labeledAt.getTime() <= REVIEW_CONSENT_WINDOW_MS
    ? headSha
    : null;
}

/**
 * レビューの方式の一覧。
 *
 * - `executing`: 読んだ後に、安全と判断すれば、コードを動かして確かめてよい
 * - `read_only`: 読むだけ。コードを動かさず、`setup` も流さない
 */
export const REVIEW_MODES = ["executing", "read_only"] as const;

/** レビューの方式。 */
export type ReviewMode = (typeof REVIEW_MODES)[number];

/**
 * 値が `ReviewMode` かを答える。DB の方式の列は検査しないので、読み戻すときに使う。
 *
 * @param value DB から読んだ文字列。
 */
export function isReviewMode(value: string): value is ReviewMode {
  return isOneOf(REVIEW_MODES, value);
}

/**
 * レビューを、読むだけにした理由の一覧。
 *
 * - `other_author`: PR を書いたのが、ログインしているユーザー自身ではないか、分からない
 * - `fork`: フォークから出された
 * - `label_read_late`: ラベルから読むまでが `REVIEW_CONSENT_WINDOW_MS` を超え、同意した先頭が分からない
 * - `head_moved`: 同意した先頭から、同意を延ばせない push で、先頭が動いた
 * - `others_reply`: ほかの人の返信を受けて始めた
 * - `model_only_reads`: レビューに選んだモデルが、codex のものである。codex には、まだ読ませることしかできない
 */
export const READ_ONLY_REASONS = [
  "other_author",
  "fork",
  "label_read_late",
  "head_moved",
  "others_reply",
  "model_only_reads",
] as const;

/** レビューを、読むだけにした理由。 */
export type ReadOnlyReason = (typeof READ_ONLY_REASONS)[number];

/**
 * レビューの方式を決める。読むだけにする理由があれば、読むだけにする。
 *
 * @param reason 読むだけにする理由(`readOnlyReasonOf` と `rereviewReadOnlyReason`)。なければ null。
 */
export function reviewModeOf(reason: ReadOnlyReason | null): ReviewMode {
  return reason === null ? "executing" : "read_only";
}

/**
 * レビューの実行を始めたきっかけ。
 *
 * - `label`: 利用者が付けたラベル。「やり直す」と、終わったタスクへのラベルの付け直し(新しいタスク)も含む
 * - `relabel`: 利用者が、レビューの結果が出たタスクの PR に、ラベルを付け直した
 * - `reply`: ファクトリーの指摘への返信を受けて、ファクトリーが自動で始めた
 * - `fix`: 渡した指摘を直す修正の実行が push したので、ファクトリーが自動で始めた
 */
const REVIEW_TRIGGERS = ["label", "relabel", "reply", "fix"] as const;

/** レビューの実行を始めたきっかけ。 */
export type ReviewTrigger = (typeof REVIEW_TRIGGERS)[number];

/**
 * 値が `ReviewTrigger` かを答える。DB のきっかけの列は検査しないので、読み戻すときに使う。
 *
 * @param value DB から読んだ文字列。
 */
export function isReviewTrigger(value: string): value is ReviewTrigger {
  return isOneOf(REVIEW_TRIGGERS, value);
}

/**
 * 1つの PR につき、返信を受けて自動で始める再レビューの、続けて行える回数の上限の既定。設定で変えられる(`count-limits.ts`)。
 *
 * 数えるのは、新しい側から続く `reply` の実行である。`label` か `relabel` の実行(「やり直す」も含む)で、数え直す。
 * 修正の後の再レビュー(`fix`)は、数えず、連なりも切らない。人の返信が、自動の再レビューに数え直されないようにするため。
 * 返信のたびに実行が1回ずつ増えるので、返信が続いても、金額と時間が増え続けない歯止めである。
 * 変えられるのは、画面からだけである。返信を書く人は、上限を外せない。
 */
export const REREVIEW_LIMIT = 3;

/**
 * 新しい側から続く、`reply` の実行の数を数える。
 *
 * @param triggers ある PR の実行のきっかけ。新しい順に並べる。
 */
export function replyStreak(triggers: readonly ReviewTrigger[]): number {
  let streak = 0;
  for (const trigger of triggers) {
    if (trigger === "reply") streak += 1;
    else if (trigger !== "fix") break;
  }
  return streak;
}

/**
 * 1つの PR につき、レビューの指摘から自動で始める修正の、上限の回数の既定。設定で変えられる(`count-limits.ts`)。
 *
 * 数えるのは、指摘を元のタスクに渡した回(`handed_off`)の数で、これ1つだけである。修正と再レビューを別に数えると、最後の再レビューの指摘が行き止まりになるため。
 * 利用者が付けたラベル(`label`、`relabel`)のレビューから数え直す。「やり直す」も数え直す。
 * 上限に達した後の指摘は、渡さず、人の確認待ちに残す。
 * 変えられるのは、画面からだけである。ラベルを付けた人は、上限を外せない。
 */
export const FINDING_FIX_LIMIT = 3;

// 指摘を渡した回の数え直しの起点か。利用者が付けたラベル(`label`、`relabel`)のレビューが、起点である。きっかけを足したときは、ここで決める。
function restartsFindingFixRounds(trigger: ReviewTrigger): boolean {
  return trigger === "label" || trigger === "relabel";
}

/**
 * 新しい側から、指摘を渡した回を数える。利用者が付けたラベルのレビューで止める。
 *
 * @param reviewsNewestFirst ある PR のレビューの記録。新しい順に並べる。
 *   `trigger` はレビューのきっかけ。`handedOff` は、その実行の指摘を渡したか。
 */
export function findingFixRounds(
  reviewsNewestFirst: readonly {
    readonly trigger: ReviewTrigger;
    readonly handedOff: boolean;
  }[],
): number {
  let rounds = 0;
  for (const review of reviewsNewestFirst) {
    if (review.handedOff) rounds += 1;
    if (restartsFindingFixRounds(review.trigger)) break;
  }
  return rounds;
}

/**
 * これから渡すレビューの前に、指摘を渡した回数を数える。
 *
 * これから渡すレビュー自身が、利用者が付けたラベルのレビューなら、それが数え直しの起点なので、0 である。
 * そうでなければ、自身の前のレビューから、新しい側へ向けて数える(`findingFixRounds`)。
 *
 * @param chainNewestFirst ある PR のレビューの記録のうち、これから渡すレビューから前の連なり。新しい順に並べ、先頭がこれから渡すレビュー自身である。空なら、記録のない実行で、0 である。
 */
export function findingFixRoundsBefore(
  chainNewestFirst: readonly {
    readonly trigger: ReviewTrigger;
    readonly handedOff: boolean;
  }[],
): number {
  const [own, ...earlier] = chainNewestFirst;
  if (own === undefined || restartsFindingFixRounds(own.trigger)) return 0;
  return findingFixRounds(earlier);
}

/**
 * 自動の再レビューを、あと何回行えるかを答える。
 *
 * @param streak 続いている `reply` の実行の数(`replyStreak`)。
 * @param limit 続けて行える回数の上限(設定の `rereviewLimit`)。
 */
export function rereviewsLeft(streak: number, limit: number): number {
  return Math.max(0, limit - streak);
}

/**
 * 返信を受けて始めた再レビューを、読むだけにする理由を決める。
 *
 * ログインしているユーザー以外が書いた返信が1つでもあれば、読むだけにする。
 * ほかの人の文を、コードを動かすエージェントに届けないため。ラベルを付け直した再レビューと、最初のレビューは、変えない。
 * 返信を受けた再レビューは、ラベルの同意(`headShaAtLabel`)を書き換えない。修正で PR の先頭が動いていれば、元の決まり(`readOnlyReasonOf`)で、すでに読むだけになる。ファクトリーの修正や衝突の解消だけで動いたときも、同意を延ばさないので、同じである。
 *
 * @param reason 元の決まりで決めた理由。なければ null。
 * @param trigger この実行のきっかけ。
 * @param replies 再レビューのきっかけになった返信。`authorIsViewer` は、ログインしているユーザーが書いたか。
 */
export function rereviewReadOnlyReason(
  reason: ReadOnlyReason | null,
  trigger: ReviewTrigger,
  replies: readonly { readonly authorIsViewer: boolean }[],
): ReadOnlyReason | null {
  if (reason !== null) return reason;
  return trigger === "reply" && replies.some((reply) => !reply.authorIsViewer)
    ? "others_reply"
    : null;
}

/**
 * PR の理由に、モデルの理由を合わせて、読むだけにする理由を決める。
 *
 * ラベルを付け直せばコードを動かせる、と人に伝える理由は、モデルの理由に替える。モデルを替えない限り、動かせないためである。
 * モデルを替えても動かせない理由(フォークと、ほかの人の PR)は、そのまま残す。
 *
 * @param model レビューの起動に渡すモデル。渡さないなら null。
 * @param reason PR のために、読むだけにする理由。なければ null。
 */
export function readOnlyReasonWith(
  model: LaunchModel | null,
  reason: ReadOnlyReason | null,
): ReadOnlyReason | null {
  return !isCodexModel(model) || reason === "fork" || reason === "other_author"
    ? reason
    : "model_only_reads";
}

/**
 * レビューを、読むだけにする理由を決める。理由がなければ、コードを動かしてよい(`reviewModeOf`)。
 *
 * コードを動かしてよいのは、PR を書いたのがログインしているユーザー自身で、同じリポジトリのブランチから出した PR だけである。
 * ほかの人の PR と、フォークの PR は、いつも読むだけにする。書いた人のコードを、利用者の Mac で動かさないため。
 * 利用者自身のフォークの PR も、読むだけにする。フォークは、リポジトリの持ち主の管理の外で変わりうるため。
 * 書いた人が分からない PR は、読むだけにする。
 * ラベルを付けたときの先頭から、先頭が変わった PR も、読むだけにする。利用者が同意したのは、別のコミットだったため。
 * 同意したときの先頭が分からないときは、ファクトリーがその PR を作ったときに push したコミットに、同意したものとして扱う。
 * ラベルを読むのが遅れても(更新を待つ間は読まない)、そのコミットまでの中身は、ファクトリーの実行が書いたものだと言えるためである。
 * そのコミットも分からなければ、読むだけにする。ラベルを付け直すと、そのときの先頭に同意したことになる。
 * 着手の準備のときに読み直した答えで決める。足したときの記録では決めない。
 * 修正の後の再レビュー(`fix`)では、同意した先頭に加えて、修正の実行が push したコミットにも同意したものとして扱う(`fixConsentedHead`)。同意した先頭は、書き換えない。
 * どちらのコミットからも、`pushes` の記録だけでつながる先頭まで、同意を延ばす(`isLinkedByPushes`)。人の push が挟まれば、延ばさない。
 * `pushes` は、きっかけごとに呼ぶ側が決める。ラベルで始まるレビュー(`label`、`relabel`)では、同意を延ばしてよい修正の実行の push(`consentedRevisionPushes`)、修正の後の再レビューでは、衝突の解消だけの実行の push である。
 *
 * @param input `authorId` は PR を書いた人のユーザーの ID(GraphQL のノードの ID)で、ユーザーでなければ null。`viewerId` はログインしているユーザーの ID。`isCrossRepository` は、PR がフォークから出されたか。`headSha` は、読み直した PR の先頭。`headShaAtLabel` は、ラベルを付けたときの先頭で、記録がなければ null。`createdHeadSha` は、ファクトリーがこの PR を作ったときに push したコミットで、作っていないか、記録がなければ、省くか null にする。`fixConsentedHeadSha` は、修正の後の再レビューで、同意を足す先頭。省くか null なら、足さない。`pushes` は、この PR の、同意を延ばしてよい push の記録。省くか空なら、同意を延ばさない。
 * @returns 読むだけにする理由。いくつも当たるときは、`READ_ONLY_REASONS` の並びで、先のもの。
 */
export function readOnlyReasonOf(input: {
  readonly authorId: string | null;
  readonly viewerId: string;
  readonly isCrossRepository: boolean;
  readonly headSha: string;
  readonly headShaAtLabel: string | null;
  readonly createdHeadSha?: string | null | undefined;
  readonly fixConsentedHeadSha?: string | null | undefined;
  readonly pushes?: readonly ConsentedPush[] | undefined;
}): ReadOnlyReason | null {
  const { headSha, pushes = [] } = input;
  if (input.authorId !== input.viewerId) return "other_author";
  if (input.isCrossRepository) return "fork";
  const consented = [
    input.headShaAtLabel ?? input.createdHeadSha,
    input.fixConsentedHeadSha,
  ].some((from) => from != null && isLinkedByPushes(from, headSha, pushes));
  if (consented) return null;
  return input.headShaAtLabel === null ? "label_read_late" : "head_moved";
}

/**
 * 読むだけの起動が、ファイルを読んだ場所の確かめの、実行ごとの合計。
 *
 * 読む起動は、一時停止と再開で、何回かに分かれる。起動を始めるたびに `started` を、確かめを受け取るたびに `audited` を足す。
 * 起動の途中でサーバーが止まると、確かめが届かず、2つの数が合わない。
 * そのほかの数は、起動ごとの確かめ(`ReadAudit`)の合計で、一時停止と再開をまたいで足していく(戻らない)。
 * - `reads`: 読む道具を呼んだ数。画面に出す
 * - `matched`: 道具を呼び、その結果を受けた数。確かめが実行まで届いた印
 * - `outside`: 読む場所が、実際に作業のフォルダの外だった数
 * - `unconfirmed`: 中とも外とも言えなかった数。結果が返らなかった呼び出しと、呼び出しのない結果を含む
 * - `unknown`: 形が読めない行と、知らない種類の行と、知らない道具の呼び出しの数
 */
export type ReviewReads = {
  readonly started: number;
  readonly audited: number;
  readonly reads: number;
  readonly matched: number;
  readonly outside: number;
  readonly unconfirmed: number;
  readonly unknown: number;
};

/**
 * レビューする PR の変更の範囲。準備のときに、手元の複製で決める。
 *
 * 範囲は、共通の祖先(`base`)から、レビューする先頭のコミットまでである。GitHub が PR の差分として見せる範囲と同じである。
 * ファクトリーは、この範囲の差分を、GitHub に問い合わせずに、エージェントへ返す。
 */
export type ReviewChanges = {
  /** 取り込み先のブランチの先頭と、レビューする先頭の、共通の祖先のコミット。 */
  readonly base: string;
  /** 範囲で変わったファイルのパス。名前の変更は追わない。パスの名前の順。 */
  readonly files: readonly string[];
};

/**
 * PR が変えたファイルのうち、ファクトリーが差分を終わりまで返していないものを返す。
 *
 * 数えるのは、実行の記録(ファクトリーが道具で返した差分)からで、エージェントの自己申告からではない。
 *
 * @param changes 準備で決めた変更の範囲。決められなかったときは null。
 * @param read 差分を終わりまで返したファイルのパス。
 * @returns 読まなかったファイルのパス。`changes.files` の順。範囲を決められなかったときは、数えられないので null。
 */
export function unreadFilesOf(
  changes: ReviewChanges | null,
  read: readonly string[],
): readonly string[] | null {
  if (changes === null) return null;
  const done = new Set(read);
  return changes.files.filter((file) => !done.has(file));
}

/**
 * 読むだけの実行の、読んだ場所の確かめの結果。
 *
 * - `confined`: 作業のフォルダの中だけを読んだと言える
 * - `outside`: 実際に外を読んだ呼び出しがある
 * - `unknown_form`: エージェントの出力に、サーバーが知らない形の行か道具があった。見落としがあるかもしれない
 * - `unconfirmed`: 外を読んだ印はないが、中だけを読んだとも言えない。確かめが届いていないか、呼び出しと結果が結べない
 */
export type ReadsVerdict =
  "confined" | "outside" | "unknown_form" | "unconfirmed";

/**
 * 読むだけの実行が、作業のフォルダの中だけを読んだと言えるかを答える。
 *
 * 実際に外を読んだ呼び出しが1つでもあれば `outside`、知らない形があれば `unknown_form` である。
 * 中だけと言えるのは、次のすべてを満たすときだけである。
 * - 読む起動を1回以上始め、始めたすべての起動の確かめが届いた
 * - 道具を呼び、結果を受けた呼び出しが1回以上ある(確かめが、実行まで届いた印。ファイルを1つも読まないレビューも、差分だけで書ける)
 * - 呼び出しと結果が、すべて結べた
 * 確かめは、読んだ後のものである。外を読むことを防ぐものではない。
 *
 * @param reads 実行ごとの合計。
 */
export function readsVerdict(reads: ReviewReads): ReadsVerdict {
  if (reads.outside > 0) return "outside";
  if (reads.unknown > 0) return "unknown_form";
  return reads.started > 0 &&
    reads.audited === reads.started &&
    reads.matched > 0 &&
    reads.unconfirmed === 0
    ? "confined"
    : "unconfirmed";
}

/**
 * 読むだけのレビューが、作業のフォルダの中だけを読んだと言えない理由を返す。
 *
 * 理由があるレビューの報告の文は、ファクトリーが自分では、どこへも渡さない。
 * GitHub への投稿は止め、後の実行の頼み(再レビューに渡す前のレビュー、監査に渡すレビューの指摘)にも載せない。
 * コードを動かす方式は、この確かめの対象でない。
 *
 * @param mode レビューの方式。
 * @param reads 実行ごとの合計。
 * @returns 言えない理由(`ReadsVerdict`)。読むだけで中だけを読んだと言えるときと、コードを動かす方式は null。
 */
export function unconfinedReads(
  mode: ReviewMode,
  reads: ReviewReads,
): Exclude<ReadsVerdict, "confined"> | null {
  if (mode !== "read_only") return null;
  const verdict = readsVerdict(reads);
  return verdict === "confined" ? null : verdict;
}

/**
 * レビュー報告の指摘の印。レビューコメントの慣習の前置きの語である。
 *
 * 並びは、直す必要の強い順である。レビューの頼み、GitHub への投稿、画面の並びが、この順を使う。
 * - `must`: 実害がある。壊れる、安全でない、データを失う、頼まれたことを満たさない。直す
 * - `nits`: 実害はないが、決まりか事実に反すると示せる。規約、誤字、古い文書。直す
 * - `imo`: どちらでもない提案。直すかは、書いた側が決める。直さないなら、理由を書く
 * - `q`: 質問。答えが出るまで、直しは求めない
 */
export const FINDING_LABELS = ["must", "nits", "imo", "q"] as const;

/** レビュー報告の指摘の印。 */
export type FindingLabel = (typeof FINDING_LABELS)[number];

/** 値が `FindingLabel` かを答える。DB の列は検査しないので、読み戻すときに使う。 */
export function isFindingLabel(value: string): value is FindingLabel {
  return isOneOf(FINDING_LABELS, value);
}

/**
 * レビュー報告の、欄ごとの長さの上限(コードポイントの数)と、件数の上限。
 *
 * 長さと件数が上限を超えても、受け付けずに断らず、上限まで切る。読んだ作業を、長さのために無駄にしないため。
 * `total` は、全部の欄を合わせた上限である。概要と止めた理由と確かめていないことを先に取り、残りに収まらない指摘を、後ろからまるごと落とす。確かめたことは、最後の残りに収まる分だけを残す。`findingChecked` は、指摘1件ごとの、確かめたことの件数である。1件の長さは、報告全体のものと同じ `checkedItem` である。
 * `unstructured` は、決まった形の報告が得られず、平文を概要に入れたときの、概要の上限である。
 */
export const REVIEW_REPORT_LIMITS = {
  summary: 2000,
  stopReason: 400,
  findings: 20,
  findingTitle: 120,
  findingBody: 3000,
  findingPath: 300,
  unverified: 8,
  unverifiedItem: 300,
  // 影響の場所(3件まで)と、立場ごとに探したこと(1件)を書いても、動かした検証などを書ける数にする。
  checked: 12,
  checkedItem: 400,
  findingChecked: 5,
  total: 30_000,
  unstructured: 8000,
} as const;

/**
 * 前の指摘1件の、再レビューの結果。保存する値である。
 *
 * - `fixed`: 直った
 * - `not_fixed`: 直っていない
 * - `decline_accepted`: 見送りに同意した
 * - `decline_rejected`: 見送りに同意しない
 * - `answered`: 質問が解けた
 * - `withdrawn`: 指摘を取り下げた
 */
export const FINDING_VERDICTS = [
  "fixed",
  "not_fixed",
  "decline_accepted",
  "decline_rejected",
  "answered",
  "withdrawn",
] as const;

/** 前の指摘1件の、再レビューの結果。 */
export type FindingVerdict = (typeof FINDING_VERDICTS)[number];

/**
 * 再レビューが、前の指摘ごとに記録した結果。
 *
 * `reviewId` は、結果をエージェントに渡した前のレビューである。後から前のレビューを探し直さずに、結果が指す指摘を辿れる。
 * `index` は、前のレビューの保存した報告の中での、指摘の位置(0 から数える)である。今の報告の指摘の並びではない。
 * 結果を書かなかった指摘は、含めない。
 */
type PreviousVerdicts = {
  readonly reviewId: string;
  readonly verdicts: readonly {
    readonly index: number;
    readonly verdict: FindingVerdict;
  }[];
};

/**
 * `must` の指摘を、どこまで確かめたかの段階。強い順に並べる。
 *
 * 数値の確度は使わない。AI の答える確度は高い値に偏り、根拠も見えないためである。
 *
 * - `reproduced`: 動かして、起きることを見た。CI のログで、この変更による失敗と分かったものも含む
 * - `traced`: どの入力で、どこを通り、何が壊れるかを、コードの場所で示した
 * - `guessed`: 途中を確かめていない
 */
export const FINDING_DEPTHS = ["reproduced", "traced", "guessed"] as const;

/** `must` の指摘を、どこまで確かめたか。 */
export type FindingDepth = (typeof FINDING_DEPTHS)[number];

/** 値が `FindingDepth` かを答える。DB の列は検査しないので、読み戻すときに使う。 */
export function isFindingDepth(value: string): value is FindingDepth {
  return isOneOf(FINDING_DEPTHS, value);
}

/** 確かめた深さの表示名。頼み、GitHub に書く文、監査が使う。画面と CLI は、同じ言葉の写しを持つ(`src/shared/review-report-text.ts`)。 */
export const FINDING_DEPTH_TEXTS = {
  reproduced: "再現した",
  traced: "道筋を示した",
  guessed: "推測",
} as const satisfies Record<FindingDepth, string>;

/**
 * 指摘の印を、確かめた深さを添えた1語にする。例は `must(推測)` である。
 *
 * @param finding 指摘の、印と深さ。
 * @returns 深さの記録がなければ、印だけ。
 */
export function findingMark(
  finding: Pick<ReviewFinding, "label" | "depth">,
): string {
  return finding.depth === null
    ? finding.label
    : `${finding.label}(${FINDING_DEPTH_TEXTS[finding.depth]})`;
}

/** レビュー報告の指摘1件。 */
export type ReviewFinding = {
  /** 指摘するファイルのパス。リポジトリ直下から。PR 全体への指摘(特定のファイルに結ばない指摘)は null。 */
  readonly path: string | null;
  /** 指摘する行。1 以上の整数。ファイル全体への指摘と、PR 全体への指摘は null。 */
  readonly line: number | null;
  readonly label: FindingLabel;
  /** 確かめた深さ。`must` だけが持つ。ほかの印と、この欄を持たない古い報告と、レビューが書かなかった指摘は null。 */
  readonly depth: FindingDepth | null;
  /** 気づいた観点。この欄を持たない古い報告と、レビューが決まった語で書かなかった指摘は null。 */
  readonly aspect: ReviewAspect | null;
  /** 短い見出し。 */
  readonly title: string;
  /** 本文。何が起きるかと、直し方。 */
  readonly body: string;
  /** この指摘について確かめたこと。確かめられなかったことも含む。1件が1行。この欄を持たない古い報告は、空である。 */
  readonly checked: readonly string[];
};

/**
 * 指摘の本文に、確かめたことを添えた文を返す。
 *
 * 直す実行へ、裏付けを落とさずに渡すために使う。
 *
 * @param finding 指摘の、本文と、確かめたこと。
 * @returns Markdown の文。確かめたことがなければ、本文だけ。
 */
export function findingBodyWithChecked(
  finding: Pick<ReviewFinding, "body" | "checked">,
): string {
  if (finding.checked.length === 0) return finding.body;
  const checked = `確認したこと:\n\n${finding.checked.map((item) => `- ${item}`).join("\n")}`;
  return finding.body === "" ? checked : `${finding.body}\n\n${checked}`;
}

/** レビュー報告の結果の一覧。 */
export const REVIEW_OUTCOMES = ["reviewed", "stopped"] as const;

/** レビュー報告の結果。 */
type ReviewOutcome = (typeof REVIEW_OUTCOMES)[number];

/**
 * レビュー報告。エージェントが欄を埋め、ファクトリーが枠と事実を決める。
 *
 * `outcome` が `stopped` のとき、コードを動かすつもりだったが、動かさずに終えた。読んだ後に、動かすのが安全でないと判断したか、`setup` が失敗した。理由は `stopReason` に書く。
 * `outcome`、`stopReason`、`mode`、`headSha`、`executed` は、ファクトリーが書く。エージェントの文には任せない。
 * `ranPrCode` は、ファクトリーの記録とエージェントの答えの、両方から決める。
 * `unstructured` が真なら、決まった形の報告が得られず、エージェントの平文を `summary` に入れた報告で、指摘は空である。
 */
export type ReviewReport = {
  readonly outcome: ReviewOutcome;
  /** 動かさずに終えた理由。`outcome` が `reviewed` なら null。 */
  readonly stopReason: string | null;
  readonly summary: string;
  readonly findings: readonly ReviewFinding[];
  /** 確かめていないこと。 */
  readonly unverified: readonly string[];
  /** 確かめたこと。この欄を持たない古い報告は、空である。 */
  readonly checked: readonly string[];
  /** レビューを始めたときの、先頭のコミットの CI に、失敗したチェックがあったか。この欄を持たない古い報告と、CI の結果を渡さなかったレビューは、偽である。 */
  readonly ciFailed: boolean;
  /** レビューに見させた観点。読む順である。この欄を持たない古い報告は null。 */
  readonly aspects: readonly ReviewAspect[] | null;
  /** レビューした PR の先頭のコミット。 */
  readonly headSha: string;
  readonly mode: ReviewMode;
  /** 読むだけにした理由。読むだけでないレビューと、理由を残す前の報告は、持たない。一時停止から再開したレビューは、PR のための理由を持たない。 */
  readonly readOnlyReason?: ReadOnlyReason | undefined;
  /** コードを動かして確かめ始めたか。`mode` が `executing` でも、始めずに終えることがある。何かを動かしたかは、`ranPrCode` が言う。 */
  readonly executed: boolean;
  /**
   * 動かして確かめる段階を終えたレビューが、この PR のコードかテストを、実際に動かしたか。
   *
   * 段階の間にコマンドを動かした記録があり、エージェントも動かしたと答えたときだけ、真である。
   * 段階を始めなかったレビューと、途中で止めたレビューは null である。この欄を持たない古い報告も null で、`executed` だけで文を決める。
   */
  readonly ranPrCode: boolean | null;
  /**
   * 前の指摘ごとの、再レビューの結果。前のレビューの結果を、エージェントに渡さなかったレビューは null。
   * 決まった形の報告が得られず、平文を概要に入れた報告(`unstructured`)も null である。
   */
  readonly previous: PreviousVerdicts | null;
  readonly unstructured: boolean;
  /** 長さか件数の上限で、エージェントが書いた分の一部を省いたか。 */
  readonly truncated: boolean;
};

/**
 * 報告が揃っているか。
 *
 * - `complete`: 最後まで終えた、決まった形の報告で、省いたものがない
 * - `stopped`: コードを動かすつもりが、動かさずに終えたか、途中で止めた
 * - `partial`: 最後まで終えたが、決まった形にならなかったか、長さか件数の上限で一部を省いた
 */
export type ReviewCompletion = "complete" | "stopped" | "partial";

/**
 * 報告が揃っているかを答える。
 *
 * @param report レビュー報告。
 */
export function reviewCompletion(
  report: Pick<ReviewReport, "outcome" | "unstructured" | "truncated">,
): ReviewCompletion {
  if (report.outcome === "stopped") return "stopped";
  return report.unstructured || report.truncated ? "partial" : "complete";
}

/**
 * 報告の指摘の件数を、言ってよいときだけ返す。
 *
 * 最後まで終えた(コードを動かすつもりが、動かさずに終えたのではない)、決まった形の報告で、省いたものがないときだけ、件数を言える。
 * ほかの報告は、指摘が空でも、指摘がないとは言えない。GitHub への投稿の「指摘がない」と、画面の件数が、同じ条件を使う。
 *
 * @param report レビュー報告。
 * @returns 指摘の件数。言えないときは null。
 */
export function completedFindingCount(report: ReviewReport): number | null {
  return reviewCompletion(report) === "complete"
    ? report.findings.length
    : null;
}

// 前の指摘が片づいたと、再レビューが判断した結果。
// 直した、質問が解けた、取り下げた、見送りに同意した。直っていないものと、見送りに同意しないものは、片づいていない。
export const SETTLING_VERDICTS: readonly FindingVerdict[] = [
  "fixed",
  "answered",
  "withdrawn",
  "decline_accepted",
];

/**
 * 再レビューが、片づいたと判断した前の指摘を返す。
 *
 * 前のレビューの結果を渡されて(`previous`)、最後まで終えた(`stopped` でない)、決まった形の報告だけが、判断を持つ。
 * 指摘が片づいたかは、結果が決める。直した、質問が解けた、取り下げた、見送りに同意した、のどれかである。
 * 結果を書かなかった指摘は、片づいていない。
 * 長さで切った報告(`truncated`)でも、結果は切らないので、読む。
 *
 * @param report 再レビューの報告。
 * @returns 判断した前のレビューの ID と、片づいた指摘の位置(前のレビューの報告の中での位置、0 から数える)。判断を持たない報告は null。
 */
export function settledPreviousFindings(
  report: ReviewReport,
): { readonly reviewId: string; readonly indexes: readonly number[] } | null {
  if (
    report.outcome !== "reviewed" ||
    report.unstructured ||
    report.previous === null
  ) {
    return null;
  }
  return {
    reviewId: report.previous.reviewId,
    indexes: report.previous.verdicts
      .filter(({ verdict }) => SETTLING_VERDICTS.includes(verdict))
      .map(({ index }) => index),
  };
}

/**
 * 報告が、何も見つけなかったと言ってよいかを答える。
 *
 * 件数を言える報告(`completedFindingCount`)で、指摘が0件のときだけ、真である。
 * 確かめていないこと(`unverified`)が残っていても、真になる。
 * 指摘のないレビューのタスクの自動の完了と、完了を待つかの判断が、この条件を使う。
 * 成功のステータスは、これより厳しい `hasNoFindingsAndNoUnverified` を使う。
 *
 * @param report レビュー報告。
 */
export function hasNoFindings(report: ReviewReport): boolean {
  return completedFindingCount(report) === 0;
}

/**
 * 報告が、何も見つけず、確かめていないことも残さなかったと言ってよいかを答える。
 *
 * 何も見つけなかった報告(`hasNoFindings`)で、確かめていないこと(`unverified`)もないときだけ、真である。
 * 成功のステータスが、この条件を使う。
 *
 * @param report レビュー報告。
 */
export function hasNoFindingsAndNoUnverified(report: ReviewReport): boolean {
  return hasNoFindings(report) && report.unverified.length === 0;
}

/**
 * エージェントが埋めた欄。形は確かめてあり、長さと件数はまだ見ていない。
 *
 * 概要だけが、なくてはならない。指摘の行は、なくてもよい。
 */
export type ReviewReportDraft = {
  readonly summary: string;
  readonly findings: readonly {
    readonly path?: string | null | undefined;
    readonly line?: number | null | undefined;
    readonly label: FindingLabel;
    readonly depth?: FindingDepth | null | undefined;
    readonly aspect?: ReviewAspect | null | undefined;
    readonly title: string;
    readonly body: string;
    readonly checked: readonly string[];
  }[];
  readonly unverified: readonly string[];
  readonly checked: readonly string[];
  /**
   * 前の指摘ごとの結果。`index` は、エージェントが見た番号(1 から数える)である。
   * 形は確かめてあり、番号の範囲と重なりはまだ見ていない。
   */
  readonly previous?:
    | readonly {
        readonly index: number;
        readonly verdict: FindingVerdict;
      }[]
    | undefined;
  /** この PR のコードかテストを動かしたかの、エージェントの答え。頼まなかったときと、答えが読めないときは、ない。 */
  readonly ranPrCode?: boolean | undefined;
};

/** ファクトリーが決める、報告の事実。エージェントの文には任せない。 */
export type ReviewReportFacts = {
  readonly headSha: string;
  readonly mode: ReviewMode;
  /** 読むだけにした理由。分からないか、読むだけでなければ、null か省く。 */
  readonly readOnlyReason?: ReadOnlyReason | null | undefined;
  /** コードを動かして確かめ始めたか。 */
  readonly executed: boolean;
  /** 動かして確かめる段階の間に、エージェントがコマンドを動かした記録があるか。段階を始めなかったときは偽。 */
  readonly ranCommand: boolean;
  /**
   * コードを動かすつもりだったが、動かさなかった理由。動かさなかったことがなければ null。
   * エージェントの判断の理由は、そのまま渡す。長さは、ここで切る。
   */
  readonly stopReason: string | null;
  /** レビューを始めたときの CI に、失敗したチェックがあったか。CI の結果を渡さなかったときは偽。 */
  readonly ciFailed: boolean;
  /** レビューに見させた観点。 */
  readonly aspects: readonly ReviewAspect[];
  /**
   * 前のレビューの結果を、エージェントに渡したときの、前のレビューの ID と、渡した指摘の数。
   * 渡していなければ null か省く。
   */
  readonly previous?:
    | {
        readonly reviewId: string;
        /** 前のレビューの指摘のうち、先頭から、エージェントが見た件数。 */
        readonly shown: number;
      }
    | null
    | undefined;
};

// この PR のコードかテストを動かしたか。記録か答えのどちらかが欠ければ、動かしたとは言わない。
// 段階を始めなかったときと、途中で止めたときは、ほかの文が事実を言うので、答えを持たない(null)。
function ranPrCodeOf(
  answer: boolean | undefined,
  facts: Pick<ReviewReportFacts, "executed" | "stopReason" | "ranCommand">,
): boolean | null {
  if (!facts.executed || facts.stopReason !== null) return null;
  return facts.ranCommand && answer === true;
}

// 指摘の確かめた深さ。`must` だけが持つ。
// 何も動かしていないレビューの「再現した」は、CI の失敗がなければ、見る方法がないので、「道筋を示した」に下げる。
function depthOf(
  finding: ReviewReportDraft["findings"][number],
  couldReproduce: boolean,
): FindingDepth | null {
  if (finding.label !== "must" || finding.depth == null) return null;
  return finding.depth === "reproduced" && !couldReproduce
    ? "traced"
    : finding.depth;
}

// 指摘に気づいた観点。見させていない観点は、記録にしない。観点ごとの指摘の数が、見させた回数と合わなくなるため。
function aspectOf(
  finding: ReviewReportDraft["findings"][number],
  facts: ReviewReportFacts,
): ReviewAspect | null {
  const { aspect } = finding;
  return aspect != null && facts.aspects.includes(aspect) ? aspect : null;
}

/**
 * エージェントが埋めた欄を、上限に収めたレビュー報告にする。
 *
 * 長さの上限を超えた欄は切る。件数の上限を超えた件は落とす。見出しも本文も空の指摘と、空の行は落とす。
 * 概要と指摘の本文は、本物の改行が1つもなければ、文字としての改行の綴り(`\n`)を、切る前に本物の改行にする(`unescapeLineBreaks`)。
 * 指摘は、印の強い順(`FINDING_LABELS`)に並べ直してから、上限で落とす。同じ印の中は、書かれた順のままである。
 * 指摘のパスが、null か、空か、空白だけなら、PR 全体への指摘にする。PR 全体への指摘は、行も null にする。
 * 確かめた深さは、`must` の指摘だけに残す。コマンドを動かした記録も CI の失敗もなければ、「再現した」を「道筋を示した」に下げる。
 * 指摘の行が、1 以上の整数でなければ、ファイル全体への指摘(null)にする。
 * 全部の欄を合わせた上限(`total`)は、概要、止めた理由、確かめていないことを先に取り、残りを指摘に使う。収まらなくなった指摘から後ろは、まるごと落とす。
 * 切ったか、落としたものがあれば、`truncated` を立てる。確かめたことだけは、切っても立てない。補足の欄なので、切れても、指摘がないと言えなくなることはないため。
 * 前のレビューの結果を渡したとき(`facts.previous`)は、前の指摘ごとの結果(`draft.previous`)を、前のレビューの報告の中での位置にして残す(`PreviousVerdicts`)。
 * 渡した範囲の外の番号と、同じ番号を2回書いた結果は、断らずに落とす。件数は、指摘の件数の上限(`findings`)までである。落としても、`truncated` は立てない。
 * 渡していないときは、書かれていても捨てて、null にする。
 * 概要が空なら、報告にならないので undefined を返す。形が合わない答えと同じに扱い、呼ぶ側が頼み直すか、平文に落とす。
 * 止めた理由(`stopReason`)があれば、報告は `stopped` で、1行にして切る。空の理由は、理由を書かなかったことの印として、固定の語にする。
 *
 * @param draft 形を確かめた、エージェントの欄。
 * @param facts ファクトリーが決めた事実。
 * @returns 上限に収めた報告。概要が空なら undefined。
 */
export function toReviewReport(
  draft: ReviewReportDraft,
  facts: ReviewReportFacts,
): ReviewReport | undefined {
  const limits = REVIEW_REPORT_LIMITS;
  const tally: Tally = { truncated: false };
  // 概要と指摘の本文は、段落を持つ欄である。二重にエスケープされた改行を、切る前に直す。
  const summary = clip(
    unescapeLineBreaks(draft.summary),
    limits.summary,
    tally,
  );
  if (summary === "") return undefined;
  const stopReason =
    facts.stopReason === null
      ? null
      : oneLine(facts.stopReason, limits.stopReason, tally);
  const room = {
    left: limits.total - sizeOfText(summary) - sizeOfText(stopReason ?? ""),
  };
  const unverified = fit(
    lines(draft.unverified, limits.unverified, limits.unverifiedItem, tally),
    room,
    sizeOfText,
    tally,
  );
  const checkedTally: Tally = { truncated: false };
  // 確かめたことの並び。補足の欄なので、省いても、報告を省いたとは言わない。
  const checkedLines = (items: readonly string[], count: number): string[] =>
    lines(items, count, limits.checkedItem, checkedTally);
  const kept = fit(
    capCount(
      draft.findings
        .map((finding): ReviewFinding => {
          const path = pathOf(finding.path, tally);
          return {
            path,
            line: path === null ? null : lineOf(finding.line),
            label: finding.label,
            depth: depthOf(
              finding,
              facts.ciFailed || (facts.executed && facts.ranCommand),
            ),
            aspect: aspectOf(finding, facts),
            title: oneLine(finding.title, limits.findingTitle, tally),
            // 本文も段落を持つ欄なので、概要と同じに直す(`unescapeLineBreaks`)。
            body: clip(
              unescapeLineBreaks(finding.body),
              limits.findingBody,
              tally,
            ),
            checked: checkedLines(finding.checked, limits.findingChecked),
          };
        })
        .filter((finding) => finding.title !== "" || finding.body !== "")
        // 強い順に並べる。件数か長さの上限で落とすのは、後ろの弱い指摘になる。同じ印の中は、書かれた順を保つ。
        .toSorted(
          (a, b) =>
            FINDING_LABELS.indexOf(a.label) - FINDING_LABELS.indexOf(b.label),
        ),
      limits.findings,
      tally,
    ),
    room,
    (finding) =>
      sizeOfText(finding.path ?? "") +
      sizeOfText(finding.title) +
      sizeOfText(finding.body),
    tally,
  );
  // 指摘をすべて収めた後の残りに、確かめたことを入れる。指摘を、その裏付けのために落とさないため。
  // PR 全体について確かめたことを先に取り、その残りを、強い指摘から順に使う。
  const checked = fit(
    checkedLines(draft.checked, limits.checked),
    room,
    sizeOfText,
    checkedTally,
  );
  const findings = kept.map((finding) => ({
    ...finding,
    checked: fit(finding.checked, room, sizeOfText, checkedTally),
  }));
  return {
    outcome: stopReason === null ? "reviewed" : "stopped",
    stopReason,
    summary,
    findings,
    unverified,
    checked,
    ciFailed: facts.ciFailed,
    aspects: facts.aspects,
    headSha: facts.headSha,
    mode: facts.mode,
    ...(facts.readOnlyReason != null && {
      readOnlyReason: facts.readOnlyReason,
    }),
    executed: facts.executed,
    ranPrCode: ranPrCodeOf(draft.ranPrCode, facts),
    previous:
      facts.previous == null
        ? null
        : {
            reviewId: facts.previous.reviewId,
            verdicts: previousVerdictsOf(draft.previous ?? [], facts.previous),
          },
    unstructured: false,
    truncated: tally.truncated,
  };
}

// 前の指摘への結果を、前のレビューの保存した報告の中での位置(0 から数える)にする。
// エージェントが見た番号は、1 から数え、見せた件数までである。範囲の外の番号と、同じ番号を2回書いた結果は、どちらが正しいか決められないので、落とす。
// 落としても報告は断らず、`truncated` も立てない。今の報告の指摘は並べ替えるが、前の報告の位置は、並べ替えの影響を受けない。
function previousVerdictsOf(
  written: NonNullable<ReviewReportDraft["previous"]>,
  previous: { readonly shown: number },
): PreviousVerdicts["verdicts"] {
  const counts = new Map<number, number>();
  for (const { index } of written)
    counts.set(index, (counts.get(index) ?? 0) + 1);
  return (
    written
      .filter(
        ({ index }) =>
          Number.isInteger(index) &&
          index >= 1 &&
          index <= previous.shown &&
          counts.get(index) === 1,
      )
      // 守りである。範囲の外と重なりを先に落とし、`shown` も指摘の件数の上限の中にあるので、実際の流れでは、ここで落ちる結果はない。
      .slice(0, REVIEW_REPORT_LIMITS.findings)
      .map(({ index, verdict }) => ({ index: index - 1, verdict }))
  );
}

// パスは、1行にして切る。空なら、PR 全体への指摘にする(null)。
function pathOf(path: string | null | undefined, tally: Tally): string | null {
  const text = oneLine(path ?? "", REVIEW_REPORT_LIMITS.findingPath, tally);
  return text === "" ? null : text;
}

// 行は、1 以上の整数だけを残す。ほかは、ファイル全体への指摘にする。
function lineOf(line: number | null | undefined): number | null {
  return typeof line === "number" && Number.isInteger(line) && line >= 1
    ? line
    : null;
}

/**
 * 決まった形の報告が得られなかったときの、平文の報告にする。
 *
 * 平文のうち、最初の空でないものを、概要に入れる。指摘と確かめていないことは空にし、`unstructured` を立てる。
 * 呼ぶ側が、使いたい順に並べて渡す。概要の上限(`summary`)は効かず、`unstructured` の上限まで残す。
 *
 * @param sources 平文の候補。値のないものは、空と同じに扱う。
 * @param facts ファクトリーが決めた事実。
 * @returns 平文の報告。どれも空なら undefined。
 */
export function unstructuredReviewReport(
  sources: readonly (string | null | undefined)[],
  facts: ReviewReportFacts,
): ReviewReport | undefined {
  for (const source of sources) {
    const tally: Tally = { truncated: false };
    const text = clip(source ?? "", REVIEW_REPORT_LIMITS.unstructured, tally);
    if (text !== "") {
      const stopReason =
        facts.stopReason === null
          ? null
          : oneLine(facts.stopReason, REVIEW_REPORT_LIMITS.stopReason, tally);
      return {
        outcome: stopReason === null ? "reviewed" : "stopped",
        stopReason,
        summary: text,
        findings: [],
        unverified: [],
        checked: [],
        ciFailed: facts.ciFailed,
        aspects: facts.aspects,
        headSha: facts.headSha,
        mode: facts.mode,
        ...(facts.readOnlyReason != null && {
          readOnlyReason: facts.readOnlyReason,
        }),
        executed: facts.executed,
        // 平文には、動かしたかの答えがない。
        ranPrCode: ranPrCodeOf(undefined, facts),
        // 決まった形の答えがないので、前の指摘ごとの結果も読めない。
        previous: null,
        unstructured: true,
        truncated: tally.truncated,
      };
    }
  }
  return undefined;
}

/**
 * 読んだ後に、コードを動かしてよいかの判断。
 *
 * 判断は、エージェントの判断であり、境界ではない。動かすコードが安全だと、保証しない。
 */
export type ReviewTriage = {
  readonly safeToExecute: boolean;
  /** 判断の理由。1行。 */
  readonly reason: string;
};

/**
 * エージェントが答えた判断を、上限に収める。
 *
 * 理由は、1行にして、止めた理由の上限(`stopReason`)まで切る。
 *
 * @param draft 形を確かめた、エージェントの答え。
 */
export function toReviewTriage(draft: {
  readonly safeToExecute: boolean;
  readonly reason: string;
}): ReviewTriage {
  return {
    safeToExecute: draft.safeToExecute,
    reason: oneLine(draft.reason, REVIEW_REPORT_LIMITS.stopReason, {
      truncated: false,
    }),
  };
}
