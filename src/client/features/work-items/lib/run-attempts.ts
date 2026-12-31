import type {
  Run,
  RunResult,
  WorkItemKind,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";
import {
  type FailureOutput,
  failureOutput,
} from "@/client/features/work-items/lib/failure-output";
import {
  type CurrentPullRequest,
  currentPullRequestOf,
} from "@/client/features/work-items/lib/run-summary";
import {
  CAUTION_LABEL,
  cautionLine,
  type CautionView,
} from "@/shared/caution-text";
import { claudeCodeVersionsText } from "@/shared/claude-code-version-text";
import { formatUsd, runTimeText } from "@/shared/duration";
import { modelAndEffortText } from "@/shared/effort-text";
import type { LimitStoppedRun } from "@/shared/limit-place-text";
import {
  rereviewLimitNote,
  REVIEW_POST_LABEL,
  reviewPostFacts,
  threadResolveLines,
} from "@/shared/review-post-text";
import { failureTextWithPlace, isStopRun } from "@/shared/run-labels";

/** 実行を始めていない修正依頼の回の ID。実行の ID とぶつからない。開閉の状態と、一番新しい回の判断に使う。 */
export const QUEUED_ATTEMPT_ID = "queued";

/**
 * 一番新しい回の ID を決める。
 *
 * 実行を始めていない修正依頼があれば、その回が一番新しい。なければ、一番新しい実行の回である。
 *
 * @param runs タスクの実行。新しい順。
 * @param queuedWaiting 実行を始めていない修正依頼があるか。
 * @returns 一番新しい回の ID。回が何もなければ空の文字列。
 */
export function newestAttemptId(
  runs: readonly Pick<Run, "id">[],
  queuedWaiting: boolean,
): string {
  return queuedWaiting ? QUEUED_ATTEMPT_ID : (runs[0]?.id ?? "");
}

/**
 * 実行の回が、一番新しい回か。実行を始めていない依頼が並んでいる間は、どの実行の回も新しくない。
 *
 * @param index 実行の回の並びの位置。新しい順で、0 が一番新しい実行。
 * @param queuedWaiting 実行を始めていない修正依頼があるか。
 */
export function isNewestRun(index: number, queuedWaiting: boolean): boolean {
  return !queuedWaiting && index === 0;
}

/**
 * 状況のタブの、1回の実行(回)が開いているか。
 *
 * 人が開閉した回は、その選択に従う。ほかは、一番新しい回だけを開く。
 * 新しい回が始まると、前の回は(人が開いていなければ)閉じ、新しい回が開く。今の進み具合を、開いてすぐ見られるようにするため。
 *
 * @param runId 調べる回の実行の ID。
 * @param newestRunId 一番新しい回の実行の ID。
 * @param toggled 人が開閉した回の、実行の ID と開いているか。
 */
export function isAttemptOpen(
  runId: string,
  newestRunId: string,
  toggled: ReadonlyMap<string, boolean>,
): boolean {
  return toggled.get(runId) ?? runId === newestRunId;
}

/**
 * 回の見出しの下に、開いて見る中身があるか。
 *
 * 成功した回は、下のどれかの中身を持つときだけ開ける。修正の実行は、頼まれたこと(`changeRequest`)を出す。
 * 入力を受けて続けた回も、人が渡した補足があれば出す(`continuationNoteOf`)。
 * 要件か設計をやり直した回も、人が添えた注文があれば出す(`redoNoteOf`)。
 * 要件(`requirements`)と設計(`design`)と PR 前のレビューの記録(`prePrReviews`)がある回も、結果を出すので、開ける。
 * 操作の録画の記録(`recording`)がある回も、録画か、録れなかった理由を出すので、開ける。
 * 画面の撮影の記録(`screenshots`)がある回も、画像か、撮れなかった理由を出すので、開ける。
 * 調査とレビューの回は、成功しても開ける。ほかの種別と同じように、段階の並び(準備、調査かレビュー、報告)を見せるため。
 *
 * @param run 実行の結果と、始めた修正依頼(なければ null)。
 * @param kind タスクの種別。
 */
export function isAttemptExpandable(
  run: Pick<
    Run,
    "result" | "changeRequest" | "prePrReviews" | "requirements" | "design"
  > &
    Partial<
      Pick<
        Run,
        | "continuesInputRequest"
        | "requirementsRedo"
        | "designRedo"
        | "recording"
        | "screenshots"
      >
    >,
  kind: WorkItemKind,
): boolean {
  return (
    run.result !== "succeeded" ||
    run.changeRequest !== null ||
    continuationNoteOf(run) !== undefined ||
    redoNoteOf(run) !== undefined ||
    run.prePrReviews.length > 0 ||
    run.requirements !== null ||
    run.design !== null ||
    (run.recording ?? null) !== null ||
    (run.screenshots ?? null) !== null ||
    kind === "investigation" ||
    kind === "review"
  );
}

/** 止まりの回の中身に置く、作業ログの最後の文へのリンクの文。作業ログの側の「最後の文を状況のタブで読む」と対になる。 */
export const STOP_MESSAGE_LINK_TEXT =
  "エージェントが最後に書いた文を作業ログで読む";

/**
 * 止まりの回の中身に、作業ログの最後の文へのリンクを置くか。
 *
 * 止まった回が進まなかった理由は、エージェントの最後の文であり、状況のタブが伝える理由に当たる。
 * 全文は作業ログの1か所に置き、状況のタブには、そこへのリンクの1行だけを置く。
 * 入力待ちのカードが、その止まりの文を全文で出している間は、すぐ上に全文があるので置かない。
 *
 * @param run 回の結果と、止まった止まり。止まらなかった回は null。
 * @param shownStopId 入力待ちのカードが見せている止まりの ID。出ていなければ null(`shownInputRequest`)。
 */
export function stopMessageLinkOf(
  run: Pick<Run, "result" | "inputRequest">,
  shownStopId: string | null,
): boolean {
  const stop = run.inputRequest;
  if (stop === null || !isStopRun(run)) return false;
  return stop.hasAgentMessage && stop.id !== shownStopId;
}

/**
 * 入力を受けて続けた回に出す、人が渡した補足を決める。
 *
 * 補足なしで続けた回と、続きでない回には、出すものがない。
 *
 * @param run 回の、続きとして始まった止まりと、その補足。続きの実行でなければ null。省くと、続きの実行ではない。
 * @returns 補足。出さないときは undefined。
 */
export function continuationNoteOf(
  run: Partial<Pick<Run, "continuesInputRequest">>,
): string | undefined {
  const note = run.continuesInputRequest?.note ?? null;
  return note === null || note.trim() === "" ? undefined : note;
}

/**
 * 要件か設計のやり直しで足された回に、出す注文を決める。
 *
 * @param run 回の、要件と設計のやり直しの注文。やり直しで足された回でなければ null。省くと、やり直しの回ではない。
 * @returns 注文。出さないときは undefined。
 */
export function redoNoteOf(
  run: Partial<Pick<Run, "requirementsRedo" | "designRedo">>,
): string | undefined {
  const note = (run.requirementsRedo ?? run.designRedo)?.note ?? null;
  return note === null || note.trim() === "" ? undefined : note;
}

/**
 * 回の見出しに添える、時間と金額(`12分`、`$1.23`)。
 *
 * 時間の決め方は `runTimeText` にある。進行中の回は一時停止を除いた時間、終わった回は始めから終わりまでで、一時停止が1分以上あれば、その長さを添える。
 * 上限は添えない。上限は設定の画面にあり、超えたら実行が理由とともに失敗するため。
 *
 * @param run 実行の結果、始めた時刻と終わった時刻(ISO 8601)、動いていた時間と一時停止していた時間(ミリ秒)、金額(米ドル)。
 * @param now 今の時刻(エポックからのミリ秒)。
 * @returns 時間と金額の文。
 */
export function attemptFigures(
  run: {
    readonly result: RunResult;
    readonly startedAt: string;
    readonly finishedAt: string | null;
    readonly activeMs: number;
    readonly pausedMs: number;
    readonly costUsd: number;
  },
  now: number,
): readonly [time: string, cost: string] {
  return [runTimeText(run, now), formatUsd(run.costUsd)];
}

/**
 * 回の見出しの下に出す、起動に使った claude の版の1行を作る。
 *
 * 版が変わったときにだけ出す。どの回にも同じ版を書くと、変わった回が埋もれるため。変わらない回の版は、作業ログの上の行にある。
 * 出すのは、次の回である。
 * - 最初の版が、前の回の版と違う回。前の回の版が1つなら、「（2.1.348 から変更）」を添える
 * - 1つの回の中で版が変わった回。版を並べて伝える。最初の版が前の回と違えば、添え書きも付ける
 * 前の回は、版を持つ回のうち、時間でいちばん近いものである(版を知らせる前に終わった回は、飛ばす)。
 * 前の回が版を2つ以上使ったときは、どれとも違うときだけ、変わったとみなす。最後に使った版を言えないので、添え書きは付けない。
 *
 * @param runs タスクの実行。新しい順。
 * @param runId 1行を作る回の実行の ID。
 * @returns 「Claude Code 2.1.349（2.1.348 から変更）」の形の文。版が変わっていない回と、版を持たない回は undefined。
 */
export function attemptVersionLine(
  runs: readonly Pick<Run, "id" | "claudeCodeVersions">[],
  runId: string,
): string | undefined {
  const index = runs.findIndex((run) => run.id === runId);
  const versions = runs[index]?.claudeCodeVersions ?? [];
  const first = versions[0];
  if (first === undefined) return undefined;
  const earlier =
    runs
      .slice(index + 1)
      .map((run) => run.claudeCodeVersions)
      .find((used) => used.length > 0) ?? [];
  const [previous, ...others] = earlier;
  const changed = previous !== undefined && !earlier.includes(first);
  if (!changed && versions.length === 1) return undefined;
  const text = claudeCodeVersionsText(versions);
  return changed && others.length === 0
    ? `${text}（${previous} から変更）`
    : text;
}

/**
 * 回の見出しの下に出す、動いたモデルと effort の1行を作る。
 *
 * 指定と違うもので動いた回にだけ出す。指定どおりの回のモデルと effort は、作業ログの起動の見出しにある。
 * 前の回とは比べない。モデルは作業ごとに選べるので、回によって工程が違えば、設定どおりでもモデルが違うため。
 *
 * @param run 実行の、動いたモデルと、食い違いの有無と、effort の組。
 * @returns 「モデル claude-sonnet-5-6（指定と違うモデル） · effort high」の形の文(`modelAndEffortText`)。指定どおりか、指定がないか、使われた値が分からなければ undefined。
 */
export function attemptModelLine(
  run: Pick<Run, "models" | "modelMismatch" | "efforts">,
): string | undefined {
  const effortMismatch = run.efforts.some(
    ({ requested, actual }) =>
      requested !== null && actual !== null && actual !== requested,
  );
  return run.modelMismatch || effortMismatch
    ? modelAndEffortText(run)
    : undefined;
}

/**
 * 回の見出しの下に出す、注意が必要な変更の1行を作る。
 *
 * PR を作った回と、同じ PR で種類が変わった回にだけ出す。同じ種類を回ごとに繰り返すと、変わった回が埋もれるため(`attemptVersionLine` と同じ考え方)。
 * 変更の要約を残さなかった回(差分を読めなかった修正など)は、飛ばして比べる。
 * レビューの回は、PR を作らないので出さない。
 *
 * @param runs タスクの実行。新しい順。
 * @param runId 1行を作る回の実行の ID。
 * @returns 「注意が必要な変更: マイグレーション」の形の文(`cautionLine`)。同じ PR の前の回にあって、この回でなくなれば「注意が必要な変更: なし」。出さない回は undefined。
 */
export function attemptCautionLine(
  runs: readonly (Pick<Run, "id" | "prNumber"> & {
    readonly changeSummary: { readonly flags: CautionView } | null;
  })[],
  runId: string,
): string | undefined {
  const index = runs.findIndex((run) => run.id === runId);
  const run = runs[index];
  if (run === undefined || run.prNumber === null) return undefined;
  if (run.changeSummary === null) return undefined;
  const line = cautionLine(run.changeSummary.flags);
  const earlier = runs
    .slice(index + 1)
    .find(
      ({ prNumber, changeSummary }) =>
        prNumber === run.prNumber && changeSummary !== null,
    )?.changeSummary;
  const before = earlier == null ? undefined : cautionLine(earlier.flags);
  if (line === before) return undefined;
  return line ?? `${CAUTION_LABEL}: なし`;
}

/**
 * 回の見出しの下に出す PR を決める。
 *
 * 右の欄の「PR」と同じ PR の回では出さない。同じ PR を2か所に出さないため。
 * 前の回の PR(閉じた PR など)は、その回に出す。中止してやり直すと、前の回の PR は、ほかのどこにも出ないため。
 *
 * @param run 回の実行の PR の番号と URL。
 * @param currentPrUrl 右の欄の「PR」に出している PR の URL。出していなければ null。
 * @returns 出す PR の番号と URL。出さないときは undefined。
 */
export function attemptPullRequestOf(
  run: { readonly prNumber: number | null; readonly prUrl: string | null },
  currentPrUrl: string | null,
): CurrentPullRequest | undefined {
  const pullRequest = currentPullRequestOf(run);
  return pullRequest === undefined || pullRequest.url === currentPrUrl
    ? undefined
    : pullRequest;
}

// 投稿の状態のうち、レビューが GitHub に書かれていない(書けたか確かめられていない)もの。
// 書いている途中(`posting`)と、書けたもの(`posted`、`posted_draft`)は、状況のタブに何も足さない。
const UNPOSTED_STATES: ReadonlySet<string> = new Set([
  "held",
  "skipped",
  "failed",
  "discarded",
  "unknown",
  "waiting_pending_review",
]);

// 指摘を直す修正の後の再レビューに引き継いだ回の、試し直しを待っていた投稿に足す文。
const CONTINUED_POST_SENTENCE =
  "この回の投稿は修正の後の再レビューに進んだので再試行しません。";

/**
 * 結果が破棄された、レビューの回の見出しの下に出す、投稿の状態の一行を決める。
 *
 * 結果のタブが出している回には、出さない。タブの「投稿」の行が同じことを言うため。
 * やり直しで結果が破棄された回は、タブに出ないので、書かれなかった理由を読める場所が、ここしかない。
 * 文は、結果のタブの「投稿」の行の最初の文(`reviewPostFacts`)と同じである。
 * 指摘を直す修正の後の再レビューに引き継いだ回(`continued`)は、試し直しを待っていた投稿に、もう試さないことを足す。
 * 書けた回と、書いている途中の回には出さない。投稿の記録がない回(投稿が切れていたか、まだ書いていない)にも出さない。
 *
 * @param run 回の、レビューの投稿の状態。レビューの実行でなければ null。
 * @param reportNote 回の報告への一行の種類(`attemptReportNote`)。
 * @returns 「投稿: 」で始まる一行。出さないときは undefined。
 */
export function attemptPostNote(
  run: Pick<Run, "reviewPost">,
  reportNote: "open" | "discarded" | "continued" | undefined,
): string | undefined {
  if (reportNote !== "discarded" && reportNote !== "continued") {
    return undefined;
  }
  const { reviewPost } = run;
  if (reviewPost === null || reviewPost.post === null) return undefined;
  if (!UNPOSTED_STATES.has(reviewPost.post.state)) return undefined;
  // 最初の文だけを使う。文の並びは、いつも1つ以上ある。
  // 結果が破棄された回は、やり直した後なので、「やり直す」でやり直せることは添えない(`canRetry` は偽)。
  const first = reviewPostFacts(reviewPost, false).lines.slice(0, 1).join("");
  const { post } = reviewPost;
  // 指摘を直す流れに引き継いだ回は、再レビューの実行が足されたので、試し直しを待っていた投稿も、もう試さない。
  const retryable =
    post.state === "waiting_pending_review" ||
    (post.state === "failed" && !post.final) ||
    (post.state === "unknown" && post.reason !== "unknown_expired");
  return reportNote === "continued" && retryable
    ? `${REVIEW_POST_LABEL}: ${first}${CONTINUED_POST_SENTENCE}`
    : `${REVIEW_POST_LABEL}: ${first}`;
}

/**
 * 一番新しいレビューの回の見出しの下に出す、自動の再レビューが上限に達したことの一行を決める。
 *
 * 達した後の返信は、再レビューを始めない。人が返信した後に何も起きない理由を、ここで伝える。
 * 前の回には出さない。上限に達した回は、ラベルの付け直しなどの新しい回で、置き換わるため。
 * 返信を受けて自動で始めた再レビューの、ふつうの文(始まり方、前の版、あと何回)は出さない。それらは `afktory show` にある。
 * 文は、`afktory show` の「再レビュー」の行と同じである(`rereviewLimitNote`)。
 *
 * @param run 回の、レビューの投稿の状態。レビューの実行でなければ null。
 * @param newest 一番新しい回か。
 * @returns 一行。出さないときは undefined。
 */
export function attemptRereviewLimitNote(
  run: Pick<Run, "reviewPost">,
  newest: boolean,
): string | undefined {
  if (!newest || run.reviewPost === null) return undefined;
  return rereviewLimitNote(run.reviewPost) ?? undefined;
}

/**
 * 再レビューの回の見出しの下に出す、前の指摘のスレッドを解決した結果の行を決める。
 *
 * 再レビューが、前の指摘は片づいたと判断して、ファクトリーが解決したスレッドの数と、解決できなかったものの数と理由である。
 * 結果は、解決を試した回に結ぶので、一番新しい回に限らず、その回に出す。
 * 解決を試していない回と、レビューの実行でない回には、出さない。
 * 文は、`afktory show` の再レビューの行と同じである(`threadResolveLines`)。
 * 結果のタブの指摘の一覧には、出さない。一覧は、その回の報告の指摘で、解決したのは、前の回の指摘のスレッドだからである。
 *
 * @param run 回の、レビューの投稿の状態。レビューの実行でなければ null。
 * @returns 行の並び。出さないときは空。
 */
export function attemptThreadResolveLines(
  run: Pick<Run, "reviewPost">,
): readonly string[] {
  return run.reviewPost === null ? [] : threadResolveLines(run.reviewPost);
}

/**
 * 失敗した回の中身に出すもの。
 *
 * - `reason`: 失敗の理由の文。知らせの帯に出ている回では undefined
 * - `check`: 通らなかった検証の名前
 * - `output`: 箱に出す出力(`failureOutput`)
 */
export type AttemptFailure = {
  readonly reason: string | undefined;
  readonly check: string | null;
  readonly output: FailureOutput | null;
};

/**
 * 失敗した回の中身に出すものを決める。
 *
 * タスクが失敗か入力待ちのとき、一番新しい回の理由は、知らせの帯か入力待ちのカードに出ているので、回の中では省く。
 * 前の回の理由は、ほかの場所に出ないので、その回に残す。
 *
 * @param run 回の実行の結果、失敗の種類、通らなかった検証、失敗の詳細。
 * @param newest 一番新しい回か。
 * @param itemStatus タスクの状態。
 * @param stopReasonInBand 知らせの帯が、入力待ちの止まった理由を言っているか(`bandShowsStopReason`)。一番新しい回の詳細から、ファクトリーの最初の文を省いてよいかを決める。
 * @returns 出すもの。失敗していない回と、出すものが何もない回は undefined(中身の箱ごと出さず、空の余白を残さないため)。
 */
export function attemptFailureOf(
  run: Pick<
    Run,
    "result" | "phase" | "failureKind" | "failedCheck" | "failureDetail"
  > &
    LimitStoppedRun,
  newest: boolean,
  itemStatus: WorkItemStatus,
  stopReasonInBand = false,
): AttemptFailure | undefined {
  if (run.result !== "failed") return undefined;
  const reason =
    run.failureKind === null ||
    (newest && (itemStatus === "failed" || itemStatus === "awaiting_input"))
      ? undefined
      : failureTextWithPlace({ ...run, failureKind: run.failureKind });
  // 帯が止まった理由を言うのは、一番新しい回だけである。前の回の詳細からは、ファクトリーの文を省かない。
  const output = failureOutput(run, newest && stopReasonInBand);
  if (reason === undefined && run.failedCheck === null && output === null) {
    return undefined;
  }
  return { reason, check: run.failedCheck, output };
}
