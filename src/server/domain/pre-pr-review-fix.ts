import { isOneOf } from "@/server/domain/is-one-of";
import { safeSpan } from "@/server/domain/markdown-code";
import type {
  FindingLabel,
  ReviewFinding,
  ReviewReport,
} from "@/server/domain/pull-request-review";
import {
  FINDING_DEPTH_TEXTS,
  FINDING_LABELS,
} from "@/server/domain/pull-request-review";
import { SHORT_SHA_LENGTH } from "@/server/domain/short-sha";
import {
  type GrantedCap,
  grantedCap,
  lesserLimit,
  LIMIT_STOP_REASONS,
  type RunLeft,
  shortageOf,
  type StageLimit,
} from "@/server/domain/stage-cap";
import { stripInvisibleCharacters } from "@/server/domain/untrusted-text";

/**
 * 指摘1件の扱いの値。
 *
 * - `fixed`: 直して、検証を通ったコミットを残した
 * - `declined`: エージェントが、直さないと決めた
 * - `answered`: エージェントが、質問に答えた
 * - `unconfirmed`: エージェントが、再現していない `must` を確かめようとして、起きるとも起きないとも確かめられなかった。直さずに、未確認の懸念として PR に書く
 * - `unfixed`: 直せなかった。直したと答えた指摘が、コミットを残せなかったときと、直しを始められなかったときである。理由は、直し全体の理由(`PrePrReviewFix.reason`)が言う
 */
const PRE_PR_FINDING_STATUSES = [
  "fixed",
  "declined",
  "answered",
  "unconfirmed",
  "unfixed",
] as const;

/** 指摘1件の扱い。 */
type PrePrFindingStatus = (typeof PRE_PR_FINDING_STATUSES)[number];

/**
 * エージェントが、指摘1件に答えた扱いの値。`unfixed` はファクトリーが決めるので、エージェントは答えない。
 *
 * `answered` は、印が `q` の指摘にだけ、`unconfirmed` は、再現していない `must` にだけ答えられる(`answerFits`)。
 */
export const PRE_PR_FINDING_ANSWERS = [
  "fixed",
  "declined",
  "answered",
  "unconfirmed",
] as const;

/** エージェントが答えた、指摘1件の扱い。 */
type PrePrFindingAnswer = (typeof PRE_PR_FINDING_ANSWERS)[number];

/**
 * 扱いの答えが、指摘の印と確かめた深さに合うかを答える。
 *
 * @param finding 指摘の、印と深さ。
 * @param answer エージェントが答えた扱い。
 */
export function answerFits(
  finding: Pick<ReviewFinding, "label" | "depth">,
  answer: PrePrFindingAnswer,
): boolean {
  if (answer === "answered") return finding.label === "q";
  return (
    answer !== "unconfirmed" ||
    finding.depth === "traced" ||
    finding.depth === "guessed"
  );
}

/** 理由の1〜2文の長さの上限(コードポイントの数)。 */
export const PRE_PR_FIX_REPLY_MAX_LENGTH = 400;

/** 全部の理由を合わせた長さの上限。20件(報告の指摘の件数の上限)が、すべて上限に近い長さでも収まる。 */
export const PRE_PR_FIX_REPLIES_TOTAL_MAX_LENGTH = 8000;

/** エージェントが書いた、指摘1件への答え。 */
export type PrePrFindingDraft = {
  /** 答える指摘の番号。1 から数える。 */
  readonly finding: number;
  readonly status: PrePrFindingAnswer;
  /** 1〜2文の理由。直したなら何を直したか、直さないならなぜか、質問なら答え。 */
  readonly reply: string;
};

/** 指摘1件の、残した扱い。保存する値である。 */
export type PrePrFindingDecision =
  | { readonly status: "unfixed" }
  | {
      readonly status: Exclude<PrePrFindingStatus, "unfixed">;
      /** エージェントが書いた理由。信頼しない文である。 */
      readonly reply: string;
    };

/**
 * コミットを残さなかった理由の値。理由が null の `not_fixed` は、エージェントが、直さないと決めたときである。
 *
 * - `budget_short`: 実行の金額の残りが、直しを始めるのに要る額(`PRE_PR_FIX_LIMITS.leastUsd`)と PR の文を書かせる予備に足りない。直しを始めなかった
 * - `time_short`: 実行の時間の残りが、同じく足りない。直しを始めなかった
 * - `budget_cap`、`time_cap`、`run_budget`、`run_time`、`run_limit`: 上限に届いた(`LIMIT_STOP_REASONS`)
 * - `agent_error`: エージェントの起動が、上限のほかの理由で終わらなかった
 * - `no_answer`: 指摘ごとの答えを、決まった形で、2回頼んでも得られなかった
 * - `not_committed`: 直したと答えた指摘があったが、コミットがなかった
 * - `verification_failed`: 直した後の検証が、1回直させても通らなかった
 * - `ci_files`: 直しが、CI のファイルを変えた
 * - `leak`: 直しのコミットに、秘密の値があったか、走査できなかった
 * - `branch_moved`: 直しが、ブランチを動かした。コミットを足すのでなく、履歴を書き換えたか、別のブランチへ移った
 * - `interrupted`: 直しの途中で、一時停止かサーバーの再起動が起きた。作業のフォルダに、コミットか変更が残っていた
 * - `unreadable_record`: 保存した記録を読み戻せなかった(読み戻すときだけ付ける。書き込みでは使わない)
 */
export const PRE_PR_FIX_STOP_REASONS = [
  "budget_short",
  "time_short",
  ...LIMIT_STOP_REASONS,
  "agent_error",
  "no_answer",
  "not_committed",
  "verification_failed",
  "ci_files",
  "leak",
  "branch_moved",
  "interrupted",
  "unreadable_record",
] as const;

/** コミットを残さなかった理由。 */
export type PrePrFixStopReason = (typeof PRE_PR_FIX_STOP_REASONS)[number];

/** 値が `PrePrFixStopReason` かを答える。DB の列は検査しないので、読み戻すときに使う。 */
export function isPrePrFixStopReason(
  value: unknown,
): value is PrePrFixStopReason {
  return isOneOf(PRE_PR_FIX_STOP_REASONS, value);
}

/**
 * PR 前のレビューの指摘を直す段の、金額と時間の上限の既定と、始めるのに要る金額と、予備。
 * 上限(`capUsd`、`capMs`)は設定で変えられる(`stage-limits.ts`)。ほかは設定にしない。
 *
 * `capUsd` と `capMs` は、直す段の全体(直す起動、答えを書かせる起動、直した後の検証と、その直し)に掛ける上限で、実行の上限の内側で効く。
 * 1つの実行の直しの合計に掛ける。一時停止の後に再開しても、使った分を引く(`prePrFixCap`)。
 * `reserveUsd` と `reserveMs` は、直した後に、PR の題と本文を書かせる分として、実行の残りに取っておく。
 * `leastUsd` は、直しを始めるのに要る金額である。実行の残りが、これと予備の合計に足りないときは、直しを始めない(`prePrFixSkipReason`)。
 * 始めたら、予備を残せる分まで、`capUsd` を上限に使う(`prePrFixCap`)。始める条件を上限と同じにすると、少し足りないだけの実行が、小さい直しも行えなくなるためである。
 *
 * 金額の上限は、大きな変更の指摘を直した実績に、余裕を足した値である。直す起動は、実装の長いセッションを続けるので、続きの起動が高くつく(#362)。
 * 時間は、型の誤りを直すだけで8分かかった前例と、検証のコマンドを流す時間を見込んで15分にした。
 */
export const PRE_PR_FIX_LIMITS = {
  capUsd: 4,
  leastUsd: 1.5,
  capMs: 15 * 60_000,
  reserveUsd: 0.5,
  reserveMs: 5 * 60_000,
} as const;

/**
 * 直しを始めるのに要る金額と時間。後の予備は含まない。
 *
 * 効いている上限が、始めるのに要る額より小さければ、その上限である。上限を上げても、増えない。
 *
 * @param limit 直しの、効いている上限。
 */
export function prePrFixNeed(limit: StageLimit): StageLimit {
  const { leastUsd, capMs } = PRE_PR_FIX_LIMITS;
  return lesserLimit(limit, { capUsd: leastUsd, capMs });
}

/**
 * 直しを始めない理由を決める。
 *
 * 始めるなら、直しを頼む。理由が両方に当たるときは、金額を先に返す。
 *
 * @param left 実行の金額と時間の残り。
 * @param limit 直しの、効いている上限。
 * @returns 始めない理由。始めるなら undefined。
 */
export function prePrFixSkipReason(
  left: RunLeft,
  limit: StageLimit,
): Extract<PrePrFixStopReason, "budget_short" | "time_short"> | undefined {
  return shortageOf(left, [prePrFixNeed(limit)], PRE_PR_FIX_LIMITS);
}

/**
 * 直す段に、これから使ってよい金額と時間を決める。直した後の予備を残し、段の合計が上限を超えない。
 *
 * @param limit 直しの、効いている上限。
 * @param spent 同じ実行の直しが、いままでに使った分。
 * @param left 実行の残り。直しを始めてよいこと(`prePrFixSkipReason`)を、先に確かめてあること。
 * @returns これからの分の上限。使い切っていれば、0 以下になる。
 */
export function prePrFixCap(
  limit: StageLimit,
  spent: { readonly costUsd: number; readonly activeMs: number },
  left: RunLeft,
): GrantedCap {
  const cap = grantedCap(limit, { spent, left, reserve: PRE_PR_FIX_LIMITS });
  return {
    ...cap,
    budgetUsd: cap.budgetUsd - spent.costUsd,
    timeMs: cap.timeMs - spent.activeMs,
  };
}

/** 直しの記録のうち、状態によらない欄。 */
type PrePrReviewFixBase = {
  readonly runId: string;
  /** レビューした、検証済みのコミット。直しの記録は、このコミットごとに1件である。 */
  readonly headSha: string;
  /** 直しを始めた時刻。 */
  readonly createdAt: Date;
};

/**
 * PR 前のレビューの指摘を直した記録。実行ごと、レビューしたコミットごとに1件である。
 *
 * エージェントを起こす前に、途中(`started`)の行を書く。終えたら、結果(`finished`)にする。
 * 一時停止やサーバーの再起動で途中のまま残った行は、次の入口が、作業のフォルダを確かめて決め直す(`interrupted`)。
 * 同じコミットの記録があれば、レビューも直しも、もう一度行わない。
 */
export type PrePrReviewFix = PrePrReviewFixBase &
  (
    | { readonly state: "started" }
    | ({
        readonly state: "finished";
        /** 指摘ごとの扱い。報告の指摘と同じ並びである。 */
        readonly findings: readonly PrePrFindingDecision[];
        /** 直しが使った金額(米ドル)。実行の合計の、直す前後の差である。画面の確かめの分は含まない。直しを始めなかったときは 0。 */
        readonly costUsd: number;
        /** 直しが使った時間(ミリ秒)。同じく前後の差。 */
        readonly activeMs: number;
      } & (
        | {
            readonly outcome: "fixed";
            readonly reason: null;
            /** 検証を通った、直した後の先頭のコミット。 */
            readonly fixedHeadSha: string;
          }
        | {
            readonly outcome: "not_fixed";
            readonly reason: PrePrFixStopReason | null;
            readonly fixedHeadSha: null;
          }
      ))
  );

/** 終えた直しの記録。 */
export type FinishedPrePrReviewFix = Extract<
  PrePrReviewFix,
  { readonly state: "finished" }
>;

/**
 * 直しの記録が、このコミットを、直した後の先頭として持つか。
 *
 * 持つなら、このコミットは、レビューも直しも済んでいる。
 *
 * @param fixes 実行の直しの記録。
 * @param head 確かめるコミット。
 */
export function hasFixedHead(
  fixes: readonly PrePrReviewFix[],
  head: string,
): boolean {
  return fixes.some(
    (fix) => fix.state === "finished" && fix.fixedHeadSha === head,
  );
}

/**
 * エージェントの答えと、止めた理由から、指摘ごとの扱いを決める。
 *
 * 止めた理由がなければ、答えのとおりにする。
 * 止めた理由があれば、コミットを残さないので、直したと答えた指摘は、直せなかった(`unfixed`)ことにする。
 * 直さないと決めた指摘と、確かめられなかった指摘と、質問への答えは、コミットによらないので、答えのまま残す。
 * 答えがなければ(直しを始めなかったか、答えを得られなかった)、すべて直せなかったことにする。
 *
 * @param count 報告の指摘の件数。
 * @param drafts 指摘の番号の順に並べた答え。件数と同じ数。なければ undefined。
 * @param stopped コミットを残さなかった理由。残したなら null。
 * @returns 報告の指摘と同じ並びの扱い。
 */
export function decisionsOf(
  count: number,
  drafts: readonly PrePrFindingDraft[] | undefined,
  stopped: PrePrFixStopReason | null,
): readonly PrePrFindingDecision[] {
  return Array.from({ length: count }, (_, index): PrePrFindingDecision => {
    const draft = drafts?.[index];
    if (draft === undefined) return { status: "unfixed" };
    if (draft.status === "fixed" && stopped !== null) {
      return { status: "unfixed" };
    }
    return { status: draft.status, reply: draft.reply };
  });
}

// 直していない扱い。後の修正で解けたかを確かめる対象でもある。
const OPEN_STATUSES: readonly PrePrFindingStatus[] = [
  "declined",
  "unconfirmed",
  "unfixed",
];

function isOpen(decision: PrePrFindingDecision | undefined): boolean {
  return decision !== undefined && OPEN_STATUSES.includes(decision.status);
}

/** 扱いごとの件数。`unfixed` は、見送った(`declined`)指摘と、確かめられなかった(`unconfirmed`)指摘と、直せなかった(`unfixed`)指摘の合計である。 */
export type FixCounts = {
  readonly fixed: number;
  readonly unfixed: number;
  readonly answered: number;
};

/**
 * 指摘の扱いを、画面と PR の本文が言う3つに数える。
 *
 * @param findings 指摘ごとの扱い。
 */
export function fixCountsOf(
  findings: readonly PrePrFindingDecision[],
): FixCounts {
  const count = (statuses: readonly PrePrFindingStatus[]) =>
    findings.filter((finding) => statuses.includes(finding.status)).length;
  return {
    fixed: count(["fixed"]),
    unfixed: count(OPEN_STATUSES),
    answered: count(["answered"]),
  };
}

/**
 * PR を作った後の修正で解けた、PR 前の指摘1件。
 *
 * 修正の実行のエージェントが、今の先頭で解けていると答え、ファクトリーが、コミットが PR を作った後のものと確かめたものである。
 */
export type LaterResolution = {
  /** 報告の指摘の番号。1 から数える。 */
  readonly finding: number;
  /** 解いたコミットの SHA。PR を作った後に足したコミットである。 */
  readonly commit: string;
};

/** 報告の指摘1件と、その番号(1 から数える)。 */
export type NumberedFinding = {
  readonly number: number;
  readonly finding: ReviewFinding;
};

/**
 * 直していない指摘を、番号を添えて返す。
 *
 * 見送った(`declined`)指摘と、確かめられなかった(`unconfirmed`)指摘と、直せなかった(`unfixed`)指摘が当たる。後の修正で解けたかを、修正の実行に確かめさせる対象である。
 *
 * @param report レビューの報告。
 * @param fix 終えた直しの記録。
 * @returns 報告の順の指摘。
 */
export function openFindingsOf(
  report: ReviewReport,
  fix: FinishedPrePrReviewFix,
): readonly NumberedFinding[] {
  return report.findings.flatMap((finding, index) =>
    isOpen(fix.findings[index]) ? [{ number: index + 1, finding }] : [],
  );
}

// 後の修正で解けた指摘を、報告の位置(0 から)から引く表にする。直していない指摘のものだけを残す。
function resolvedByIndex(
  fix: FinishedPrePrReviewFix,
  resolutions: readonly LaterResolution[],
): ReadonlyMap<number, string> {
  const map = new Map<number, string>();
  for (const { finding, commit } of resolutions) {
    if (isOpen(fix.findings[finding - 1])) map.set(finding - 1, commit);
  }
  return map;
}

// 節の1行目の件数。後の修正で解けた指摘は、直していない件数から外して、別に数える。
function sectionCountText(
  fix: FinishedPrePrReviewFix,
  resolved: number,
): string | undefined {
  const counts = fixCountsOf(fix.findings);
  return fixCountText(
    { ...counts, unfixed: counts.unfixed - resolved },
    resolved,
  );
}

const SECTION_HEADING = "#### PR 前のレビューの指摘";

/**
 * 扱いごとの件数の句にする。0件のものは書かない。
 *
 * PR の本文の節の1行目と、監査の頼みの背景が使う。
 *
 * @param counts 扱いごとの件数(`fixCountsOf`)。
 * @param resolvedLater PR を作った後の修正で解けた指摘の件数。`counts.unfixed` には含めずに渡す。省くと 0。
 * @returns 「直した1件、直していない2件」の形の句。全部0件(指摘ごとの扱いが空)なら undefined。
 */
export function fixCountText(
  counts: FixCounts,
  resolvedLater = 0,
): string | undefined {
  const said = [
    ["直した", counts.fixed],
    ["後の修正で解けた", resolvedLater],
    ["直していない", counts.unfixed],
    ["回答した", counts.answered],
  ]
    .filter(([, number]) => number !== 0)
    .map(([label, number]) => `${label}${number}件`);
  return said.length === 0 ? undefined : said.join("、");
}

// 直していない指摘に、直し全体の理由を書く文。コミットを残さなかった理由ごとに持つ。
const STOP_REASON_TEXTS = {
  budget_short: "1回の実行の残りの金額が足りず、直しを始められなかったため",
  time_short: "1回の実行の残りの時間が足りず、直しを始められなかったため",
  budget_cap: "直しの金額の上限に達したため",
  time_cap: "直しの時間の上限に達したため",
  run_budget: "1回の実行の金額の上限に達したため",
  run_time: "1回の実行の時間の上限に達したため",
  run_limit: "実行の上限に達したため",
  agent_error: "エージェントの起動が終わらなかったため",
  no_answer: "決まった形の回答が得られなかったため",
  not_committed: "直したと回答したが、コミットがなかったため",
  verification_failed: "直そうとしたが、検証が通らなかったため",
  ci_files: "直しが CI のファイルを変えたため",
  leak: "直しのコミットに秘密の値があったか、走査できなかったため",
  branch_moved: "直しがブランチを動かしたため",
  interrupted: "直しの途中で止まったため",
  unreadable_record: "保存した記録を読み込めなかったため",
} as const satisfies Record<PrePrFixStopReason, string>;

/**
 * 直していない指摘に添える、直し全体の理由の文。
 *
 * @param reason コミットを残さなかった理由。
 */
export function stopReasonText(reason: PrePrFixStopReason): string {
  return STOP_REASON_TEXTS[reason];
}

// 指摘の場所。パスがなければ、変更全体。
function locationOf(finding: ReviewFinding): string {
  if (finding.path === null) return "変更全体";
  return finding.line === null
    ? finding.path
    : `${finding.path}:${finding.line}`;
}

// 記録に書くエージェントの文は、`<` と `>` を全角にして、コードの範囲にする。
// 本文に書く文なので、`</details>` が記録の構造として読まれないよう、`safeSpan` が隠す前に直す。
function spanOf(text: string, hidden: string, max: number): string {
  const flat = stripInvisibleCharacters(text).replaceAll(/\s+/g, " ").trim();
  return flat === ""
    ? hidden
    : safeSpan(flat.replaceAll("<", "＜").replaceAll(">", "＞"), hidden, max);
}

/** PR の本文の節に書く、指摘の行の数の上限。超えた分は、数だけを書く。 */
const SECTION_LINES_MAX = 10;

/** 節の行の文字数の合計の上限。本文が、GitHub の大きさの上限に近づかないため。 */
const SECTION_CHARS_MAX = 3_000;

/** 節の行に書く、題と理由の長さの上限(コードポイントの数)。 */
const SECTION_TITLE_MAX = 100;
const SECTION_REASON_MAX = 200;

// 書けない文の代わりに書く、決まった文。
const HIDDEN_TEXT = "表示できない文";
const HIDDEN_PATH = "表示できないパス";

// 指摘の扱いを言う語。起きるかを確かめられなかった `must` は、誤りと示して見送ったものと、見分けられるようにする。
function stateText(
  decision: PrePrFindingDecision,
  resolvedBy: string | undefined,
): string {
  if (resolvedBy !== undefined) return "後の修正で解けた";
  if (decision.status === "answered") return "回答した";
  return decision.status === "unconfirmed"
    ? "直していない（未確認の懸念）"
    : "直していない";
}

// 指摘の行。印、確かめた深さ、場所、題、理由の順。エージェントとリポジトリから来た文は、コードの範囲にする。
// 後の修正で解けた指摘は、見送った理由の代わりに、解いたコミットを書く。
function findingLine(
  finding: ReviewFinding,
  decision: PrePrFindingDecision,
  fix: FinishedPrePrReviewFix,
  resolvedBy: string | undefined,
): string {
  const reason =
    resolvedBy !== undefined
      ? `解いたコミット: \`${resolvedBy.slice(0, SHORT_SHA_LENGTH)}\``
      : decision.status === "unfixed"
        ? stopReasonText(fix.reason ?? "unreadable_record")
        : spanOf(decision.reply, HIDDEN_TEXT, SECTION_REASON_MAX);
  const depth =
    finding.depth === null ? "" : `（${FINDING_DEPTH_TEXTS[finding.depth]}）`;
  const location = safeSpan(locationOf(finding), HIDDEN_PATH, 300);
  const title =
    finding.title === ""
      ? ""
      : ` ${spanOf(finding.title, HIDDEN_TEXT, SECTION_TITLE_MAX)}`;
  return `${stateText(decision, resolvedBy)} \`${finding.label}\`${depth} ${location}${title} — ${reason}`;
}

// 節に並べる指摘。直していない指摘(後の修正で解けたものを含む)と、答えた質問だけ。印の強い順に、同じ印の中は報告の順に並べる。
function listedFindings(
  report: ReviewReport,
  fix: FinishedPrePrReviewFix,
  resolved: ReadonlyMap<number, string>,
): readonly {
  finding: ReviewFinding;
  decision: PrePrFindingDecision;
  resolvedBy: string | undefined;
}[] {
  const listed = report.findings.flatMap((finding, index) => {
    const decision = fix.findings[index];
    return decision === undefined || decision.status === "fixed"
      ? []
      : [{ finding, decision, resolvedBy: resolved.get(index) }];
  });
  const rank = (label: FindingLabel) => FINDING_LABELS.indexOf(label);
  return listed.toSorted(
    (left, right) => rank(left.finding.label) - rank(right.finding.label),
  );
}

/**
 * 直していない `must` の指摘があるかを答える。
 *
 * 見送った(`declined`)指摘と、確かめられなかった(`unconfirmed`)指摘と、直せなかった(`unfixed`)指摘が当たる。質問の `q` と、直した指摘と、後の修正で解けた指摘は当たらない。
 * 記録の折りたたみの見出しに、印を出すかを決める。
 *
 * @param report レビューの報告。
 * @param fix 終えた直しの記録。
 * @param resolutions PR を作った後の修正で解けた指摘。省くと、ない。
 */
export function hasUnfixedMust(
  report: ReviewReport,
  fix: FinishedPrePrReviewFix,
  resolutions: readonly LaterResolution[] = [],
): boolean {
  const resolved = resolvedByIndex(fix, resolutions);
  return openFindingsOf(report, fix).some(
    ({ number, finding }) =>
      finding.label === "must" && !resolved.has(number - 1),
  );
}

/** 秘密の値の走査を通らなかった節に、エージェントの文の代わりに書く行。 */
const WITHHELD_LINE = "秘密の値の走査を通らなかったため、中身を省いた";

/**
 * 節の文が、秘密の値の走査を通らなかったときの節にする。
 *
 * エージェントが書いた文(題、場所、理由)は、1つも書かない。件数と、省いたことだけを書く。
 * 見つかった中身は、どこにも書かない。
 *
 * @param fix 終えた直しの記録。
 * @param resolutions PR を作った後の修正で解けた指摘。件数だけを書く。省くと、ない。
 * @returns 記録に足す文。件数がないとき(指摘ごとの扱いが空)は、空である。
 */
export function fixSectionWithheld(
  fix: FinishedPrePrReviewFix,
  resolutions: readonly LaterResolution[] = [],
): readonly string[] {
  const summary = sectionCountText(fix, resolvedByIndex(fix, resolutions).size);
  if (summary === undefined) return [];
  return [SECTION_HEADING, summary, WITHHELD_LINE];
}

/**
 * PR の本文の、ファクトリーの記録に足す節にする。
 *
 * 1行目に、直した件数と、後の修正で解けた件数と、直していない件数と、答えた件数を、0件でないものだけ書く。
 * 指摘ごとの扱いが空のとき(読み込めなかった記録)は、件数がないので、節を書かない。
 * その後に、直していない指摘と、答えた質問だけを、印と場所と題と理由で並べる。直した指摘は、件数だけである。
 * 直していない指摘のうち、PR を作った後の修正で解けたもの(`resolutions`)は、「後の修正で解けた」とし、理由の代わりに、解いたコミットを書く。
 * 場所、題、エージェントが書いた理由は、コードの範囲にして書く。メンションと HTML と、Issue を閉じる語が、効かないようにするため。
 * 長い題と理由は、切る。行は10行までで、文字数の合計も3,000までである。超えた分は、「ほかN件」と数だけを書く。
 * 直した指摘しかなければ、1行目だけを書く。
 *
 * @param report レビューの報告。
 * @param fix 終えた直しの記録。
 * @param resolutions PR を作った後の修正で解けた指摘。直していない指摘のものだけを使う。省くと、ない。
 * @returns 記録に足す文。空の行でつなぐ並び。
 */
export function fixSection(
  report: ReviewReport,
  fix: FinishedPrePrReviewFix,
  resolutions: readonly LaterResolution[] = [],
): readonly string[] {
  const resolved = resolvedByIndex(fix, resolutions);
  const summary = sectionCountText(fix, resolved.size);
  if (summary === undefined) return [];
  const lines: string[] = [];
  let chars = 0;
  const listed = listedFindings(report, fix, resolved);
  for (const { finding, decision, resolvedBy } of listed) {
    const line = findingLine(finding, decision, fix, resolvedBy);
    if (
      lines.length >= SECTION_LINES_MAX ||
      chars + line.length > SECTION_CHARS_MAX
    ) {
      break;
    }
    lines.push(line);
    chars += line.length;
  }
  const omitted = listed.length - lines.length;
  return [
    SECTION_HEADING,
    summary,
    ...(lines.length === 0
      ? []
      : [
          [...lines, ...(omitted > 0 ? [`ほか${omitted}件`] : [])]
            .map((line) => `- ${line}`)
            .join("\n"),
        ]),
  ];
}
