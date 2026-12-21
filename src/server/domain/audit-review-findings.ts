import type {
  PrePrAuditFinding,
  PrePrFindingHandling,
} from "@/server/domain/audit-pre-pr-review";
import type { ChangeRequestReplyKind } from "@/server/domain/change-request";
import { stopReasonText } from "@/server/domain/pre-pr-review-fix";
import {
  FINDING_LABELS,
  type ReviewFinding,
} from "@/server/domain/pull-request-review";
import type { HandoffRefusal } from "@/server/domain/review-handoff";
import {
  stripHiddenHtml,
  stripInvisibleCharacters,
  toSingleLine,
  truncateText,
} from "@/server/domain/untrusted-text";

/** 監査の頼みに載せる、レビューの指摘の件数の上限。 */
export const AUDIT_REVIEW_FINDINGS_MAX = 40;

/** 指摘1件を載せる長さの上限(コードポイントの数)。超えたら先頭だけを残す。 */
export const AUDIT_REVIEW_FINDING_MAX_LENGTH = 600;

/**
 * 載せる指摘の文の長さの合計の上限(UTF-16 の単位の数)。
 *
 * 合計の最大である。実際の上限は、元の項目の説明などが長いとき、作業項目の説明の上限(10,000)に収まるよう、これより小さくなる(`mergedAuditText`)。
 * 件数の上限より先に、この合計に当たることが多い。
 */
export const AUDIT_REVIEW_FINDINGS_TOTAL_MAX = 5000;

/**
 * レビューの指摘の枠の、最低の長さ(UTF-16 の単位の数)。
 *
 * いまある改善案は、この枠を残した後の余りに載せ、入らない分は後ろから落とす(`mergedAuditText`)。
 * 案の一覧が、レビューの指摘を押し出して、監査がレビューの見送りを見直せなくなることを防ぐため。
 * 元の項目の説明などが、枠より前の文を長くしても、案を載せなければ、この枠を割らない。
 */
export const AUDIT_REVIEW_FINDINGS_FLOOR = 2000;

// 欄ごとの長さの上限(コードポイントの数)。指摘1件の上限に収めるため、本文と返信は短くする。
const TITLE_MAX = 120;
const PATH_MAX = 100;
const BODY_MAX = 300;
const REPLY_MAX = 150;

/** 修正の実行が、指摘に返した答え。 */
type AuditFindingReply = {
  readonly kind: ChangeRequestReplyKind;
  readonly body: string;
};

/**
 * 指摘の扱い。記録から分かる範囲だけを持つ。
 *
 * - `unrecorded`: そのレビューの、渡すかの判断の記録がない
 * - `handed_off`: 元の項目の修正に渡した。修正の実行の答えが記録にあれば `reply` に持つ
 * - `not_handed_off`: 渡さなかった。理由は判断の記録の値である
 */
type AuditFindingHandling =
  | { readonly kind: "unrecorded" }
  | { readonly kind: "handed_off"; readonly reply: AuditFindingReply | null }
  | { readonly kind: "not_handed_off"; readonly reason: HandoffRefusal };

/** 監査の頼みに載せる、PR を作った後のレビューの指摘1件。レビューの報告の指摘と、記録から分かる扱いである。 */
type PullRequestAuditFinding = Omit<ReviewFinding, "checked"> & {
  readonly review: "pull_request";
  /** 報告を持つレビューの何回目か。1 から数え、古いほうが小さい。報告のないレビューと、読み戻せない報告は数えない。 */
  readonly round: number;
  /** レビューの報告の中での位置。0 から数える。 */
  readonly index: number;
  readonly handling: AuditFindingHandling;
};

/**
 * 監査の頼みに載せる、レビューの指摘1件。
 *
 * どのレビューの指摘かを `review` で持つ。PR を作った後のレビュー(`pull_request`)の指摘は、元の項目の修正に渡したかの扱いを持つ。
 * PR 前のレビュー(`pre_pr`)の指摘は、PR を作る前の直しの扱いを持つ。渡す扱いは、PR 前のレビューにはない。
 */
export type AuditReviewFinding = PullRequestAuditFinding | PrePrAuditFinding;

// 渡さなかった理由ごとの、扱いの文。
// `src/shared/review-handoff-text.ts` と同じ理由を、別の形で持つ。層の決まりで、server は shared を import できず、共有できない。
// 理由を足すときは、両方に足す(`HandoffRefusal` の網羅は、型が確かめる)。渡す指摘がないことと、機能の前のレビューは、理由ではなく事実を書く。
const REFUSAL_TEXTS: Readonly<Record<HandoffRefusal, string>> = {
  no_findings: "元の項目の修正に渡さなかった。理由: 渡す指摘がないと記録した",
  incomplete_report:
    "元の項目の修正に渡さなかった。理由: 最後まで終えたレビューの報告ではなかった",
  setting_off:
    "元の項目の修正に渡さなかった。理由: 「指摘の自動修正」が切れていた",
  review_closed:
    "元の項目の修正に渡さなかった。理由: レビューの項目が完了か中止になっていた",
  not_factory_pull_request:
    "元の項目の修正に渡さなかった。理由: ファクトリーが作った PR のレビューではなかった",
  origin_unverified:
    "元の項目の修正に渡さなかった。理由: PR のリポジトリを GitHub の ID で確かめられなかった",
  not_current_pull_request:
    "元の項目の修正に渡さなかった。理由: 元の項目の今の PR のレビューではなかった",
  untrusted_chain:
    "元の項目の修正に渡さなかった。理由: コードを動かさないレビューか、ほかの人の返信を受けたレビューだった",
  post_discarded:
    "元の項目の修正に渡さなかった。理由: 下書きのレビューを人が捨てた",
  post_held: "元の項目の修正に渡さなかった。理由: レビューの投稿を関所が止めた",
  mention_found:
    "元の項目の修正に渡さなかった。理由: 通知の印が残る文を含んでいた",
  local_path:
    "元の項目の修正に渡さなかった。理由: この Mac のパスかユーザー名を含んでいた",
  leak_found: "元の項目の修正に渡さなかった。理由: 秘密の値を含んでいた",
  window_expired:
    "元の項目の修正に渡さなかった。理由: レビューが終わってから期間を過ぎた",
  origin_not_in_review:
    "元の項目の修正に渡さなかった。理由: 元の項目が完了か中止か失敗になった",
  pull_request_unreadable:
    "元の項目の修正に渡さなかった。理由: PR を GitHub から読めなかった",
  pull_request_closed:
    "元の項目の修正に渡さなかった。理由: PR が閉じられていた",
  label_missing:
    "元の項目の修正に渡さなかった。理由: レビューを頼んだラベルが外されていた",
  label_not_yours:
    "元の項目の修正に渡さなかった。理由: ラベルを付けたのが利用者でなかった",
  head_moved:
    "元の項目の修正に渡さなかった。理由: PR の先頭がレビューした版から動いていた",
  head_unknown:
    "元の項目の修正に渡さなかった。理由: ファクトリーが最後に push したコミットの記録がなかった",
  minor_only:
    "元の項目の修正に渡さず、人の確認を待った。理由: 2回目からの再レビューに must の指摘がなかった",
  questions_only:
    "元の項目の修正に渡さず、人の確認を待った。理由: 再レビューに質問しかなかった",
  limit_reached:
    "元の項目の修正に渡さなかった。理由: この PR の自動の修正が上限に達していた",
  before_handoff: "指摘を渡す機能の前のレビューなので、渡したかは記録にない",
};

// 修正の実行の答えの種別の言葉。
const REPLY_WORDS: Readonly<Record<ChangeRequestReplyKind, string>> = {
  fix: "直した",
  answer: "答えた",
  decline: "直さないと答えた",
};

// 人かエージェントが書いた文から、見えない文字と、描画されない HTML を除く。
function visible(text: string): { text: string; cutToEnd: boolean } {
  return stripHiddenHtml(stripInvisibleCharacters(text));
}

// 複数行の文を、上限まで切り、各行を字下げする。字下げは、本文の行が、指摘の先頭の行に見えないようにするため。
function indentedBlock(
  text: string,
  max: number,
): { lines: string[]; cutToEnd: boolean } {
  const cleaned = visible(text);
  const cut = truncateText(cleaned.text, max, "start");
  const body = cut.truncated ? `${cut.text}…` : cut.text;
  return {
    lines: body.split("\n").map((line) => `  ${line}`),
    cutToEnd: cleaned.cutToEnd,
  };
}

function handlingText(handling: AuditFindingHandling): string {
  switch (handling.kind) {
    case "unrecorded":
      return "記録にない（渡すかの判断が記録されていない）";
    case "handed_off":
      return handling.reply === null
        ? "元の項目の修正に渡した（修正の実行の返信は、記録にない）"
        : `元の項目の修正に渡した（修正の実行の返信: ${REPLY_WORDS[handling.reply.kind]}）`;
    case "not_handed_off":
      return REFUSAL_TEXTS[handling.reason];
  }
}

// PR 前のレビューの指摘の扱いの文。直しの記録にないことは、記録にないと書く。
function prePrHandlingText(handling: PrePrFindingHandling): string {
  switch (handling.kind) {
    case "fixed":
      return "PR を作る前に直した";
    case "declined":
      return "PR を作る前に、直さないと決めた";
    case "answered":
      return "PR を作る前に、質問に答えた";
    case "unfixed":
      return handling.reason === null
        ? "直していない（理由は、記録にない）"
        : `直していない（理由: ${stopReasonText(handling.reason)}）`;
    case "no_fix_record":
      return "直しの記録がない";
    case "fix_unfinished":
      return "直しを始めた記録だけがあり、終えた記録がない";
    case "fix_unreadable":
      return "直しの記録を読み戻せなかった（この指摘の扱いは分からない）";
  }
}

// 指摘の扱いの文。
function findingHandlingText(finding: AuditReviewFinding): string {
  return finding.review === "pre_pr"
    ? prePrHandlingText(finding.handling)
    : handlingText(finding.handling);
}

// 扱いに添える、エージェントの文。PR を作った後は修正の実行の返信、PR 前は直しの理由である。ないときは null。
function agentTextOf(
  finding: AuditReviewFinding,
): { readonly label: string; readonly body: string } | null {
  if (finding.review === "pre_pr") {
    const { handling } = finding;
    return handling.kind === "fixed" ||
      handling.kind === "declined" ||
      handling.kind === "answered"
      ? { label: "エージェントの理由:", body: handling.reply }
      : null;
  }
  return finding.handling.kind === "handed_off" &&
    finding.handling.reply !== null
    ? { label: "返信:", body: finding.handling.reply.body }
    : null;
}

// どのレビューの指摘かを言う句。PR 前のレビューが複数回あるときだけ、何回目かを添える。
function reviewText(finding: AuditReviewFinding): string {
  if (finding.review === "pull_request") {
    return `PR のレビュー（${finding.round}回目）`;
  }
  return finding.rounds === 1
    ? "PR 前のレビュー"
    : `PR 前のレビュー（${finding.round}回目）`;
}

function locationText(finding: AuditReviewFinding): string {
  // PR 前のレビューの時点では、PR がまだない。
  if (finding.path === null) {
    return finding.review === "pre_pr" ? "変更全体" : "PR 全体";
  }
  const path = toSingleLine(visible(finding.path).text, PATH_MAX);
  return finding.line === null ? path : `${path}:${finding.line}`;
}

// 指摘1件の文。長さの上限を超えたら、先頭だけを残す。
function entryText(
  finding: AuditReviewFinding,
  position: number,
): { text: string; shortened: boolean } {
  const title = visible(finding.title);
  const body = indentedBlock(finding.body, BODY_MAX);
  const agentText = agentTextOf(finding);
  const replyBlock =
    agentText === null ? null : indentedBlock(agentText.body, REPLY_MAX);
  const cut =
    title.cutToEnd || body.cutToEnd || (replyBlock?.cutToEnd ?? false);
  const text = [
    `[${position}] ${finding.label} ${locationText(finding)} — ${reviewText(finding)}`,
    `扱い: ${findingHandlingText(finding)}`,
    // 見送りが妥当かを見る材料なので、長い本文に押し出されて切れないよう、本文より前に置く。
    ...(agentText === null || replyBlock === null
      ? []
      : [agentText.label, ...replyBlock.lines]),
    `見出し: ${toSingleLine(title.text, TITLE_MAX)}`,
    "本文:",
    ...body.lines,
    ...(cut ? ["注: 閉じていない HTML の構文があったので、後ろを除いた"] : []),
  ].join("\n");
  const limited = truncateText(text, AUDIT_REVIEW_FINDING_MAX_LENGTH, "start");
  return {
    text: limited.truncated ? `${limited.text}…` : limited.text,
    shortened: limited.truncated,
  };
}

// 直した記録がある指摘か。修正の実行が「直した」と答えたものと、PR を作る前に直したものである。
function isFixed(finding: AuditReviewFinding): boolean {
  if (finding.review === "pre_pr") return finding.handling.kind === "fixed";
  return (
    finding.handling.kind === "handed_off" &&
    finding.handling.reply?.kind === "fix"
  );
}

// 直した記録がある指摘は最後。それぞれの中は、重い順(must が先)、同じなら新しいレビュー、同じなら報告の中の順。
// 監査は、見送りが妥当だったかを見る。直した指摘が枠を埋めて、直していない指摘を押し出さないようにするため。
// PR 前のレビューは、PR を作った後のどのレビューより古い。
function byPriority(a: AuditReviewFinding, b: AuditReviewFinding): number {
  return (
    Number(isFixed(a)) - Number(isFixed(b)) ||
    FINDING_LABELS.indexOf(a.label) - FINDING_LABELS.indexOf(b.label) ||
    Number(a.review === "pre_pr") - Number(b.review === "pre_pr") ||
    b.round - a.round ||
    a.index - b.index
  );
}

/**
 * レビューの指摘を、監査の頼みに載せる文にする。
 *
 * 直した記録がある指摘を最後にし、それぞれの中を、重い順(`must` が先)、同じ重さなら新しいレビューの順に並べ、上限に収まるところまでを載せる。PR 前のレビューは、PR を作った後のレビューより古い。
 * 上限は、件数(`AUDIT_REVIEW_FINDINGS_MAX`)と、文の長さの合計(`totalMax`)である。
 * 合計は、指摘の間の空の行を含め、UTF-16 の単位で数える。本文は、指摘ごとの上限で先に切れやすい。
 * 入らない指摘に出会ったら、そこで止める。後ろの軽い指摘を先に載せて、順を崩さないため。
 * 指摘の見出し、本文、パス、修正の実行の返信は、人かエージェントが書いた文なので、見えない文字と描画されない HTML を除く。
 * 各行の字下げで、本文の行が、指摘の先頭の行に見えないようにする。
 * 区切りで囲むのは、呼び出し側である。
 *
 * @param findings 載せる候補の指摘。並びは問わない。
 * @param totalMax 載せる文の長さの合計の上限。呼び出し側が、説明の残りの長さから決める(`AUDIT_REVIEW_FINDINGS_TOTAL_MAX` が最大)。
 * @returns `text` は載せる文。`shown` は載せた件数。`omitted` は省いた件数。`shortened` は、長さの上限で切った指摘があるか。
 */
export function excerptReviewFindings(
  findings: readonly AuditReviewFinding[],
  totalMax: number,
): {
  readonly text: string;
  readonly shown: number;
  readonly omitted: number;
  readonly shortened: boolean;
} {
  const sorted = [...findings].sort(byPriority);
  const entries: string[] = [];
  let length = 0;
  let shortened = false;
  for (const finding of sorted.slice(0, AUDIT_REVIEW_FINDINGS_MAX)) {
    const entry = entryText(finding, entries.length + 1);
    // 指摘の間の空の行の分も数える。
    const cost = entry.text.length + (entries.length === 0 ? 0 : 2);
    if (length + cost > totalMax) break;
    entries.push(entry.text);
    length += cost;
    shortened ||= entry.shortened;
  }
  return {
    text: entries.join("\n\n"),
    shown: entries.length,
    omitted: sorted.length - entries.length,
    shortened,
  };
}
