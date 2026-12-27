import type { EntryReplyKind, ReplyPost } from "@/shared/api-types";
import {
  FINDING_FIX_LABELS,
  type FindingFixStatus,
} from "@/shared/finding-fix-text";
import {
  PRE_PR_UNCONFIRMED_LABEL,
  PRE_PR_UNFIXED_LABEL,
  type PrePrFindingFix,
} from "@/shared/pre-pr-review-text";
import { replyPostLine, threadResolveLine } from "@/shared/reply-post-text";
import { REPLY_KIND_LABELS } from "@/shared/run-labels";

/**
 * 指摘の直し方の状態。PR を出した後に、修正の実行が直した指摘の状態(`FindingFixStatus`)と、
 * PR を出す前に、実装のセッションが直した指摘の状態(`PrePrFindingFix`)を、同じ形の行に出す。
 */
export type ShownFixStatus = FindingFixStatus | PrePrFindingFix["status"];

/** 指摘の直し方の状態の表示名。 */
export const SHOWN_FIX_LABELS = {
  ...FINDING_FIX_LABELS,
  unfixed: PRE_PR_UNFIXED_LABEL,
  unconfirmed: PRE_PR_UNCONFIRMED_LABEL,
} as const satisfies Record<ShownFixStatus, string>;

/**
 * ファイルの場所(`ファイル:行`)を、フォルダ、ファイルの名前、行に分ける。指摘の場所と、作業ログのファイルの行が使う。
 *
 * 幅が足りないとき、フォルダの側だけを省き、ファイルの名前と行を残すためである。
 *
 * @param location 場所。行は `12` か `9-12` で、ないこともある。
 * @returns つなぐと元の場所に戻る3つの部分。フォルダは末尾の `/` を、行は先頭の `:` を持つ。ないものは空の文字列。
 */
export function splitLocation(location: string): {
  readonly folder: string;
  readonly file: string;
  readonly line: string;
} {
  const line = /:\d+(?:-\d+)?$/.exec(location)?.[0] ?? "";
  const path = location.slice(0, location.length - line.length);
  const start = path.lastIndexOf("/") + 1;
  return { folder: path.slice(0, start), file: path.slice(start), line };
}

// まとめの文に並べる順。決着したものを先に言う。
const SUMMARY_ORDER = [
  "fixed",
  "declined",
  "answered",
  "failed",
  "fixing",
] as const satisfies readonly FindingFixStatus[];

// すべてが同じ状態のときに、「すべて」を付ける状態。「すべて修正中」とは言わない。
const SETTLED: ReadonlySet<FindingFixStatus> = new Set([
  "fixed",
  "declined",
  "answered",
]);

/**
 * 指摘の一覧の見出しに添える、直し方の状態のまとめを作る。
 *
 * すべてが同じ状態なら、行ごとに繰り返さずに、ここで1回だけ言う。
 *
 * @param statuses 指摘ごとの状態。状態を言えない指摘は null。
 * @returns 「すべて修正済み」「修正済み4件、見送り2件」の形の文。状態を言えない指摘は数えない。どの指摘も言えなければ null。
 */
export function findingStatusSummary(
  statuses: readonly (FindingFixStatus | null)[],
): string | null {
  const counts = SUMMARY_ORDER.map((status) => ({
    status,
    count: statuses.filter((each) => each === status).length,
  })).filter(({ count }) => count > 0);
  const [first, ...others] = counts;
  if (first === undefined) return null;
  if (others.length === 0 && first.count === statuses.length) {
    const label = FINDING_FIX_LABELS[first.status];
    return first.count > 1 && SETTLED.has(first.status)
      ? `すべて${label}`
      : label;
  }
  return counts
    .map(({ status, count }) => `${FINDING_FIX_LABELS[status]}${count}件`)
    .join("、");
}

// 答えの種類と同じことを言う、直し方の状態。
const STATUS_OF_REPLY = {
  fix: "fixed",
  decline: "declined",
  answer: "answered",
} as const satisfies Record<EntryReplyKind, FindingFixStatus>;

/**
 * 指摘への答えの上に添える、答えの種類の名前を決める。
 *
 * 状態が同じことを言うときは、繰り返さない。答えを書いた後に実行が失敗したときなどは、状態だけでは、直したのか見送ったのかが分からないので、名前を出す。
 *
 * @param status 指摘の直し方の状態。言えなければ null。
 * @param kind 答えの種類。
 * @returns 名前。添えないときは null。
 */
export function replyCaption(
  status: FindingFixStatus | null,
  kind: EntryReplyKind,
): string | null {
  return STATUS_OF_REPLY[kind] === status ? null : REPLY_KIND_LABELS[kind];
}

/** 指摘への答えの、GitHub への投稿の状態を、出す場所で分けたもの。 */
type ReplyPostParts = {
  /** 閉じた行でも見せる知らせ。返信できなかったか、スレッドを解決できなかったとき。 */
  readonly alerts: readonly string[];
  /** 開いた中身の終わりに出す、済んだことの文。 */
  readonly done: readonly string[];
  /** 書いたコメントを開く URL。なければ null。 */
  readonly link: string | null;
};

/**
 * 指摘への答えの、GitHub への投稿の状態を、閉じた行でも見せる知らせと、開いた中身に出す文に分ける。
 *
 * 済んだことは、開いたときに分かればよい。返信を止めたことなどは、人が見落とさないよう、閉じた行に出す。
 *
 * @param post 投稿の記録。まだなければ null。
 * @returns 閉じた行の知らせと、開いた中身の文とリンク。記録がなければ、どれも空である。
 */
export function replyPostParts(post: ReplyPost | null): ReplyPostParts {
  if (post === null) return { alerts: [], done: [], link: null };
  const reply = replyPostLine(post);
  const thread = threadResolveLine(post);
  const replied = post.state === "posted" || post.state === "posting";
  const resolved = post.thread?.state === "resolved";
  const threads = thread === null ? [] : [thread];
  return {
    alerts: [...(replied ? [] : [reply.text]), ...(resolved ? [] : threads)],
    done: [...(replied ? [reply.text] : []), ...(resolved ? threads : [])],
    link: reply.link,
  };
}

/**
 * 開いている行の集まりから、1行の開閉を入れ替える。
 *
 * @param opened 開いている行の鍵。
 * @param key 押した行の鍵。
 * @returns 新しい集まり。
 */
export function toggled(
  opened: ReadonlySet<string>,
  key: string,
): ReadonlySet<string> {
  const next = new Set(opened);
  if (!next.delete(key)) next.add(key);
  return next;
}
