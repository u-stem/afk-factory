import type { Metrics, ReviewFinding, ReviewReport } from "@/shared/api-types";

/**
 * レビュー報告の指摘の印の並び。直す必要の強い順で、`afkctl metrics` の表が、この順に並べる。
 *
 * サーバーの `FINDING_LABELS`(`src/server/domain/pull-request-review.ts`)を写したものである。
 * 値と順の SSOT はサーバー側にあり、ここは同じ値を同じ順で持つ。テストが、サーバーの並びと突き合わせる。
 */
export const REVIEW_FINDING_LABELS: readonly ReviewFinding["label"][] = [
  "must",
  "nits",
  "imo",
  "q",
];

/** レビュー報告の指摘の印の表示名。画面と `afkctl show` が、同じ言葉を使う。 */
export const REVIEW_FINDING_LABEL_TEXT = {
  must: "MUST",
  nits: "NITS",
  imo: "IMO",
  q: "Q",
} as const satisfies Record<ReviewFinding["label"], string>;

/** `must` の指摘を、どこまで確かめたかの表示名。画面と `afkctl show` が、GitHub に書く文(`src/server/domain/pull-request-review.ts` の `FINDING_DEPTH_TEXTS`)と同じ言葉を使う。テストが突き合わせる。 */
export const REVIEW_FINDING_DEPTH_TEXT = {
  reproduced: "再現した",
  traced: "道筋を示した",
  guessed: "推測",
} as const satisfies Record<NonNullable<ReviewFinding["depth"]>, string>;

/** 期間の数字が、`must` の指摘を分ける、確かめた深さの鍵。API の `reviews.mustDepthCounts` の鍵である。 */
type MustDepthKey = keyof Metrics["reviews"]["mustDepthCounts"];

/**
 * `must` の指摘を、確かめた深さで分けた件数の行の名前。`afkctl metrics` と画面の「統計」が、この順に並べる。
 *
 * 順は、サーバーの `MUST_DEPTH_KEYS`(`src/server/domain/metrics.ts`)と同じである。テストが突き合わせる。
 */
const MUST_DEPTH_ROWS = [
  { key: "reproduced", name: REVIEW_FINDING_DEPTH_TEXT.reproduced },
  { key: "traced", name: REVIEW_FINDING_DEPTH_TEXT.traced },
  { key: "guessed", name: REVIEW_FINDING_DEPTH_TEXT.guessed },
  { key: "unrecorded", name: "深さの記録なし" },
] as const satisfies readonly { key: MustDepthKey; name: string }[];

/**
 * `must` の指摘を、確かめた深さで分けた件数の行を作る。
 *
 * PR 前のレビューはコードを動かさないので、再現した指摘がない。その行は作らない。
 *
 * @param counts 期間の数字の、深さごとの件数。
 * @param prePr PR 前のレビューの件数か。省くと偽。
 * @returns 深さごとの、鍵、行の名前(「MUST（推測）」)、件数。0件の深さも含む。
 */
export function mustDepthRows(
  counts: Readonly<Record<MustDepthKey, number>>,
  prePr = false,
): readonly { key: MustDepthKey; label: string; count: number }[] {
  return MUST_DEPTH_ROWS.filter(
    ({ key }) => !prePr || key !== "reproduced",
  ).map(({ key, name }) => ({
    key,
    label: `${REVIEW_FINDING_LABEL_TEXT.must}（${name}）`,
    count: counts[key],
  }));
}

/** レビューのタスクの、結果のタブの名前。 */
export const REVIEW_RESULT_LABEL = "レビュー結果";

/** レビューの結果が、保存されているのに読み戻せなかったときの文。 */
export const REVIEW_UNREADABLE_TEXT = "レビュー結果を読み込めませんでした。";

/** レビューの結果が、まだないときの文。 */
export const REVIEW_EMPTY_TEXT = "レビュー結果はまだありません。";

/** 指摘が1件もないときの文。 */
export const NO_FINDINGS_TEXT = "指摘はありません。";

/**
 * コードを動かして確かめたかを、1文で言う。
 *
 * ファクトリーが決めた事実だけを言う。動かさなかった理由は、エージェントが書いた文を含むので、ここには入れない。
 * 理由は、`reviewStopReasonLabel` の名前を付けて、引用として別に出す。
 *
 * 動かす段階を終えても、何も動かさなかったレビュー(`ranPrCode` が偽)は、動かして確かめたと言わない。答えのない古い報告(null)は、動かし始めたかで決める。
 * 動かさずに終えたときの文は、GitHub に書く文(`src/server/domain/review-post.ts` の `REVIEW_NOT_RUN_TEXT`)と同じである。テストが突き合わせる。
 *
 * @param report レビュー報告の、方式と、動かし始めたかと、実際に動かしたか。
 */
export function reviewModeText(
  report: Pick<ReviewReport, "mode" | "executed" | "ranPrCode">,
): string {
  if (report.ranPrCode === false) {
    return "コードは動かせましたが、動かさずに終えました。";
  }
  if (report.executed) return "コードを動かして確かめました。";
  if (report.mode === "read_only") {
    return "コードは動かしていません。この PR は読むだけにしています。";
  }
  return "コードは動かしていません。";
}

/**
 * 動かさなかった理由(`stopReason`)の名前。
 *
 * 理由は、エージェントが書いた文を含む。ファクトリーが決めた事実とは分けて、引用として出す。
 * 動かし始めた後に止めたときは、「止めた理由」にする。
 *
 * @param report レビュー報告の、動かしたか。
 */
export function reviewStopReasonLabel(
  report: Pick<ReviewReport, "executed">,
): string {
  return report.executed ? "止めた理由" : "理由";
}

/** 特定のファイルに結ばない指摘(`path` が null)の、場所の代わりに出す言葉。 */
const REVIEW_PR_LEVEL_TEXT = "PR 全体";

/**
 * 指摘の場所を、`path:line` の形で書く。行がなければ、パスだけである。パスがなければ(PR 全体への指摘)、`REVIEW_PR_LEVEL_TEXT` である。
 *
 * @param finding 指摘の、パスと行。
 * @param whole パスがないときに出す言葉。省くと「PR 全体」。PR のレビューではないレビュー(PR 前のレビュー)は、まだ PR がないので、別の言葉を渡す。
 */
export function findingLocationText(
  finding: Pick<ReviewFinding, "path" | "line">,
  whole: string = REVIEW_PR_LEVEL_TEXT,
): string {
  if (finding.path === null) return whole;
  return finding.line === null
    ? finding.path
    : `${finding.path}:${finding.line}`;
}

/**
 * コミットの ID を、見分けられる長さに縮める。
 *
 * @param sha コミットの ID(40桁)。
 */
export function shortSha(sha: string): string {
  return sha.slice(0, 7);
}

/**
 * レビュー報告の見出し。画面のレビュー結果のタブと、`afkctl show` が、同じ名前を同じ順(概要、指摘、確かめていないこと、確かめたこと)で使う。
 *
 * キーの並びが、報告に出す順である。
 */
export const REVIEW_REPORT_HEADINGS = {
  summary: "概要",
  findings: "指摘",
  unverified: "確かめていないこと",
  checked: "確かめたこと",
} as const;
