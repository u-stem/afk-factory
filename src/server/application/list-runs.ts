import type {
  FindingFixProgress,
  FindingFixView,
} from "@/server/application/finding-fix-progress";
import type { FixRereviewWaits } from "@/server/application/fix-rereview-waits";
import { redoableGateOf } from "@/server/application/gate-document-records";
import { redoableMockupOf } from "@/server/application/mockup-redo-records";
import type { StopResumes } from "@/server/application/paused-runs";
import type { ChangeRequestRepository } from "@/server/application/ports/change-request-repository";
import type { Clock } from "@/server/application/ports/clock";
import type { DesignRefutationRepository } from "@/server/application/ports/design-refutation-repository";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type {
  FixRereviewState,
  FixRereviewStore,
} from "@/server/application/ports/fix-rereview-store";
import type { GateRedoRepository } from "@/server/application/ports/gate-redo-repository";
import type { InputRequestRepository } from "@/server/application/ports/input-request-repository";
import type { MockupRevisionRepository } from "@/server/application/ports/mockup-revision-repository";
import type { PrePrReviewRepository } from "@/server/application/ports/pre-pr-review-repository";
import type { ReplyPostStore } from "@/server/application/ports/reply-post-store";
import type {
  HandoffRecord,
  ReviewHandoffStore,
} from "@/server/application/ports/review-handoff-store";
import type {
  ReviewPostStore,
  ReviewPostView,
} from "@/server/application/ports/review-post-store";
import type { ReviewThreadResolveStore } from "@/server/application/ports/review-thread-resolve-store";
import type { RunDesignRepository } from "@/server/application/ports/run-design-repository";
import type { RunLaunchRepository } from "@/server/application/ports/run-launch-repository";
import type { RunRecordingRepository } from "@/server/application/ports/run-recording-repository";
import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { RunRequirementsRepository } from "@/server/application/ports/run-requirements-repository";
import type { RunScreenshotsRepository } from "@/server/application/ports/run-screenshots-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { requestStandingOf } from "@/server/application/review-post-request-standing";
import {
  type ChangeRequest,
  type ChangeRequestEntry,
  isFindingEntryKind,
  type NoCommitEnding,
} from "@/server/domain/change-request";
import type { DecisionEntry } from "@/server/domain/decision-entry";
import type { RunDesign } from "@/server/domain/design";
import type { FinishedDesignRefutation } from "@/server/domain/design-refutation";
import type {
  FixRereviewOutcome,
  FixRereviewWaitReason,
} from "@/server/domain/finding-fix-rereview";
import {
  type FindingFixStatus,
  judgeFindingFix,
} from "@/server/domain/finding-fix-status";
import { combinesGates, patternOfRun } from "@/server/domain/flow-pattern";
import { GATE_DOCUMENTS, type GateRedo } from "@/server/domain/gate-document";
import {
  countThreadResolves,
  type ReplyPost,
  type ThreadResolve,
  type ThreadResolveCount,
} from "@/server/domain/github-reply";
import { inputOutcome } from "@/server/domain/input-request";
import type { MockupRevision } from "@/server/domain/mockup-revision";
import { POST_WINDOW_MS } from "@/server/domain/post-attempt";
import type { PrePrReview } from "@/server/domain/pre-pr-review";
import type {
  FinishedPrePrReviewFix,
  PrePrReviewFix,
} from "@/server/domain/pre-pr-review-fix";
import type { RecordingReason, RunRecording } from "@/server/domain/recording";
import type { RunRequirements } from "@/server/domain/requirements";
import {
  REVIEW_DRAFT_WATCH_MS,
  type ReviewPostRequestStanding,
} from "@/server/domain/review-post";
import type { StopResumeState } from "@/server/domain/run";
import { type CostBreakdown, costBreakdownOf } from "@/server/domain/run-cost";
import {
  claudeCodeVersionsOf,
  effortsOfLaunches,
  hasModelMismatch,
  type LaunchEffort,
  modelsOfLaunches,
  type RunLaunch,
} from "@/server/domain/run-launch";
import type {
  RunScreenshots,
  ScreenshotResult,
} from "@/server/domain/screenshots";

/** PR 前のレビューの記録に、その指摘を直した結果を添えたもの。 */
type ListedPrePrReview = PrePrReview & {
  /** 指摘を直した結果。直しの途中の記録と、直しの記録がないコミットは null。 */
  readonly fix: FinishedPrePrReviewFix | null;
};

// 実行の直しの記録のうち、レビューしたコミットの、終えた記録。
function finishedFixOf(
  fixes: readonly PrePrReviewFix[],
  headSha: string,
): FinishedPrePrReviewFix | null {
  return (
    fixes.find(
      (fix): fix is FinishedPrePrReviewFix =>
        fix.state === "finished" && fix.headSha === headSha,
    ) ?? null
  );
}

/**
 * 状況のタブに並べる実行。
 *
 * `prClosed` は、PR がマージされずに閉じられた実行か。
 * `noCommitEnding` は、依頼のコミットを足さずに成功で終えた実行の、終わり方(頼まれていない衝突の解消だけを push した実行を含む)。答えだけで終えたもの(`request_answered`)と、直さないと決めたもの(`request_declined`)がある。それ以外は null。
 * `changeRequest` は、修正の実行を始めた依頼。PR を作る実行と、依頼を結ばずに足された実行は null。
 * `inputRequest` は、この実行が止まった入力待ちの止まりと、その行き先と、エージェントの最後の文が残っているか(`hasAgentMessage`)。止まらなかった実行は null。
 * 最後の文の本文は返さない。画面が、状況のタブから作業ログの文へのリンクを出すかを決めるためだけに、あるかどうかを添える。
 * `continuesInputRequest` は、この実行が続きとして始まった止まりと、人が渡した補足(`note`。補足なしは null)。続きの実行でなければ null。
 * 依頼の `posts` は、中身の ID ごとの、GitHub への返信の投稿の記録。`resolves` は、中身の ID ごとの、返信したスレッドを解決した結果の記録。`notice` は、失敗か中止の知らせの記録。記録のないものは持たない。
 * `reviewPost` は、レビューの実行の、GitHub への投稿の状態。レビューの実行でなければ null。`enabled` は、投稿が入っているか(「PR のレビュー」と「レビューの投稿」の両方が入っているか)。
 * `draftUnwatched` は、下書きとして書いてから、見張る長さ(`REVIEW_DRAFT_WATCH_MS`)を過ぎて、もう読み戻していないか。
 * `postRequest` は、人が「GitHub に投稿する」を頼める状態。頼みを受ける側と同じ関数(`requestStandingOf`)で、頼める候補のレビュー(`ReviewPostStore.findRequestable`)から決める。候補は、確認待ちのタスクの、いちばん新しい実行で、報告を読み戻せるものだけである。
 * `reviewOn` は、「PR のレビュー」が入っているか。切れている間は、見張りが投稿を流さないので、頼んだ投稿も書かれない。
 * `handoff` は、レビューの実行の、指摘を元のタスクの修正に渡す判断。判断していない実行と、レビューの実行でない実行は null。
 * `findingFixes` は、渡した指摘それぞれの、直し方の状態(`judgeFindingFix`)。渡していない実行と、レビューの実行でない実行は空。状態を言えない指摘は含めない。
 * `prePrReviews` は、PR 前のレビューの記録(報告を含む)。画面と CLI が、実行の回に出す。
 * 記録ごとに、その指摘を直した結果(`fix`)を添える。直しの途中の記録と、直しの記録がないコミットは null。
 * `claudeCodeVersions` は、実行の起動が使った claude の版を、使った順に、重ねずに並べたもの。版を知らない起動は含めず、`system/init` まで届いた起動がなければ空。ファクトリーが `system/init` から読み、版の形を確かめた値である。
 * `models` は、実行の起動で動いたモデルの完全な名前を、使った順に、重ねずに並べたもの。起動が呼んだモデル(`result` の `modelUsage` から読む)があればそれを、なければ `system/init` のモデルを使う。どちらも知らない起動は含めず、`system/init` まで届いた起動がなければ空。
 * `modelMismatch` は、モデルを頼んだのに、呼んだモデルのどれも頼んだ別名の系統でなかった起動が、1つでもあるか。呼んだモデルが分からない起動は数えない。
 * `efforts` は、実行の起動の、頼んだ effort と実際に使われた effort の組を、起動した順に、重ねずに並べたもの(`effortsOfLaunches`)。1つの起動の中では、費用の高い順。`system/init` まで届いた起動がなければ空。
 * `costBreakdown` は、実行の費用の、工程ごとの内訳(`costBreakdownOf`)。起動の記録だけから作るので、呼び出しの記録(`run_api_calls`)は読まない。集計を持つ起動がなければ null。
 * `design` は、設計の段階が書いた設計と、内容の指紋と、設計が使った費用と時間。設計の段階を通らない実行と、設計を記録していない実行は null。
 * `fixRereview` は、渡した指摘を直す修正の実行が push した後の、再レビューの状態。渡していない実行と、修正の実行がまだ push していない実行は null。
 * 待っているとき(`pending`)は、「PR のレビュー」が入っているか(`reviewOn`)も持つ。切れている間は、再レビューを判断しないため。
 * また、決めずに待っている理由(`waiting`)も持つ。ラベルを確かめられないか、承認と自動マージを読めないときの理由で、ほかの待ちは null。
 */
type ListedFixRereview =
  | {
      readonly kind: "pending";
      readonly reviewOn: boolean;
      readonly waiting: FixRereviewWaitReason | null;
    }
  | { readonly kind: "decided"; readonly outcome: FixRereviewOutcome };

export type ListedRun = Run & {
  readonly prClosed: boolean;
  /**
   * ファクトリーが止まった後に、ファクトリーが自分で再開するか(`StopResumeState`)。
   * `will_resume` のとき、画面と CLI と MCP は、利用者に再開を求めず、自動で再開すると伝える。`gave_up` のとき、自動では再開しなかったと伝える。
   */
  readonly stopResume: StopResumeState;
  readonly noCommitEnding: NoCommitEnding | null;
  readonly changeRequest: {
    readonly entries: readonly ChangeRequestEntry[];
    readonly requestedAt: Date;
    /** 中身の ID ごとの、レビューの指摘の、この実行での直し方の状態(`judgeFindingFix`)。指摘でない中身と、状態を言えない指摘は持たない。 */
    readonly findingStatuses: ReadonlyMap<string, FindingFixStatus>;
    readonly posts: ReadonlyMap<string, ReplyPost>;
    /** 中身の ID ごとの、返信したスレッドを解決した結果の記録。解決を試していない中身は持たない。 */
    readonly resolves: ReadonlyMap<string, ThreadResolve>;
    readonly notice: ReplyPost | null;
  } | null;
  readonly inputRequest: {
    readonly id: string;
    readonly state: ReturnType<typeof inputOutcome>;
    /** エージェントの最後の文が残っているか。本文は持たない。 */
    readonly hasAgentMessage: boolean;
  } | null;
  readonly continuesInputRequest: {
    readonly id: string;
    readonly note: string | null;
    /** 「続ける」を送った入口。入口の分からない前の記録は null。 */
    readonly entry: DecisionEntry | null;
  } | null;
  readonly reviewPost:
    | (ReviewPostView & {
        readonly enabled: boolean;
        readonly draftUnwatched: boolean;
        readonly postRequest: ReviewPostRequestStanding;
        readonly reviewOn: boolean;
        /** 自動の再レビューを続けて行える回数の上限(設定の `rereviewLimit`)。 */
        readonly rereviewLimit: number;
        /** 再レビューが片づいたと判断した前の指摘のスレッドを、解決した結果。結果ごとの数で、試し直すかは、解決を試す期間(`POST_WINDOW_MS`)の中かでも決まる。解決を試していなければ空。 */
        readonly threadResolves: readonly ThreadResolveCount[];
      })
    | null;
  readonly handoff: HandoffRecord | null;
  readonly findingFixes?: readonly FindingFixView[] | undefined;
  readonly fixRereview?: ListedFixRereview | null | undefined;
  /** PR 前のレビューの記録。記録した順で、新しいものが最後。PR 前にレビューしていない実行は空。 */
  readonly prePrReviews: readonly ListedPrePrReview[];
  /** 実行の起動が使った claude の版。使った順で、重ねない。知らせた起動がなければ空。 */
  readonly claudeCodeVersions: readonly string[];
  /** 実行の起動で動いたモデルの完全な名前。使った順で、重ねない。知らない起動は含めず、知らせた起動がなければ空。 */
  readonly models: readonly string[];
  /** 頼んだモデルと違う系統のモデルだけが動いた起動が、1つでもあるか。分からない起動は数えない。 */
  readonly modelMismatch: boolean;
  /** 頼んだ effort と、実際に使われた effort の組。起動した順(1つの起動の中では、費用の高い順)で、重ねない。起動の記録がなければ空。 */
  readonly efforts: readonly LaunchEffort[];
  /** 実行の費用の、工程ごとの内訳。集計を持つ起動がなければ null。 */
  readonly costBreakdown: CostBreakdown | null;
  /** 要件の段階の要件。要件の段階を通らない実行と、要件を記録していない実行は null。 */
  readonly requirements: RunRequirements | null;
  /** 要件のやり直しで足された実行の、人の注文(`note`)。やり直しで足された実行でなければ null。 */
  readonly requirementsRedo: Pick<GateRedo, "note" | "entry"> | null;
  /** 人が要件のやり直しを頼んで、終えた実行か。 */
  readonly requirementsRedone: boolean;
  /** 人が、要件の確認で、もう1回やり直しを頼めるか。要件の門で止めた実行だけが持つ。上限(設定の `gateRedoLimit`)に達していれば false。 */
  readonly requirementsRedoable: boolean;
  /**
   * 人が、設計の確認で、要件のやり直しを頼めるときの、要件の指紋。頼めなければ null。
   * パターンで要件が設計の前にあり、設計の門で止めた実行だけが持つ。流れのいちばん新しい要件の指紋で、その実行が書いた要件とは限らない。
   * 要件のやり直しの上限に達しているときも null。
   */
  readonly requirementsRedoDigestAtDesign: string | null;
  /** 設計の段階の設計。設計の段階を通らない実行と、設計を記録していない実行は null。 */
  readonly design: RunDesign | null;
  /** 設計の反証の記録。設計を記録していない実行と、反証より前に設計を書いた実行は null。 */
  readonly designRefutation: FinishedDesignRefutation | null;
  /** 設計のやり直しで足された実行の、人の注文(`note`)。やり直しで足された実行でなければ null。 */
  readonly designRedo: Pick<GateRedo, "note" | "entry"> | null;
  /** 人が設計のやり直しを頼んで、終えた実行か。 */
  readonly designRedone: boolean;
  /** 人が、設計の確認で、もう1回やり直しを頼めるか。設計の門で止めた実行だけが持つ。上限(設定の `gateRedoLimit`)に達していれば false。 */
  readonly designRedoable: boolean;
  /** 人が頼んだ、画面のモックアップの直し。番号の順で、頼んでいなければ空。 */
  readonly mockupRevisions: readonly MockupRevision[];
  /** 人が、設計の確認で、画面のモックアップの直しを頼めるか。上限(設定の `mockupRedoLimit`)に達していれば false。残りの金額と時間は、頼みを受けるときに確かめる。 */
  readonly mockupRedoable: boolean;
  /** 終えた操作の録画の記録。録る条件に当たらなかった実行と、録っている途中の実行は null。実行の「録画を残す」の入切(`recording`)とは別である。 */
  readonly screenRecording: ListedRecording | null;
  /** 終えた画面の撮影の記録。撮る条件に当たらなかった実行と、撮っている途中の実行は null。 */
  readonly screenshots: ListedScreenshots | null;
};

/** 状況のタブに出す、画面の撮影の記録。`screens` の並びは、画像の番号の順である。 */
type ListedScreenshots = {
  readonly headSha: string;
  /** 撮ったときに、人が、並べる見本の設計を承認していたか。 */
  readonly mockupApproved: boolean;
  /** 並べる見本が、設計から分けた親のタスクのものか。 */
  readonly mockupOfParent: boolean;
} & ScreenshotResult;

// 撮影の記録を、画面に出す形にする。途中の記録は、結果がないので出さない。
// 見本を持つ実行が、このタスクの実行になければ、親のタスクのものである。親を完全に消して、実行がもうないときも同じである。
function listedScreenshots(
  record: RunScreenshots | undefined,
  ownRunIds: ReadonlySet<string>,
): ListedScreenshots | null {
  if (record?.state !== "finished") return null;
  const { headSha, mockupApproved, mockupRunId } = record;
  const base = {
    headSha,
    mockupApproved,
    mockupOfParent: !ownRunIds.has(mockupRunId),
  };
  switch (record.outcome) {
    case "captured":
      return {
        ...base,
        outcome: "captured",
        reason: null,
        screens: record.screens,
      };
    case "partial":
      return {
        ...base,
        outcome: "partial",
        reason: record.reason,
        screens: record.screens,
      };
    case "not_captured":
      return {
        ...base,
        outcome: "not_captured",
        reason: record.reason,
        screens: null,
      };
  }
}

/** 状況のタブに出す、操作の録画の記録。`reason` は、録れなかったときだけ持つ。 */
type ListedRecording = {
  readonly headSha: string;
} & (
  | { readonly outcome: "recorded"; readonly reason: null }
  | { readonly outcome: "not_recorded"; readonly reason: RecordingReason }
);

// 録画の記録を、画面に出す形にする。途中の記録は、結果がないので出さない。
function listedRecording(
  recording: RunRecording | undefined,
): ListedRecording | null {
  if (recording?.state !== "finished") return null;
  const { headSha } = recording;
  return recording.outcome === "recorded"
    ? { headSha, outcome: "recorded", reason: null }
    : { headSha, outcome: "not_recorded", reason: recording.reason };
}

// 保存先の状態を、画面に出す形にする。待っているときは、「PR のレビュー」が入っているかと、待っている理由を添える。
function listedFixRereview(
  state: FixRereviewState | undefined,
  reviewOn: boolean,
  waiting: FixRereviewWaitReason | undefined,
): ListedFixRereview | null {
  if (state === undefined) return null;
  if (state.kind === "invalid") throw state.error;
  return state.kind === "pending"
    ? { kind: "pending", reviewOn, waiting: waiting ?? null }
    : state;
}

// 実行ごとの記録。記録のない実行は null。
function valueOf<T>(records: ReadonlyMap<string, T>, runId: string): T | null {
  return records.get(runId) ?? null;
}

// 画面のモックアップの直しの欄。頼めるかは、頼みを受ける側(`createRedoMockup`)と、同じ関数で決める。
function mockupRevisionFactsOf(
  deps: Parameters<typeof redoableMockupOf>[0],
  run: Run,
  records: ReadonlyMap<string, readonly MockupRevision[]>,
): Pick<ListedRun, "mockupRevisions" | "mockupRedoable"> {
  const mockupRevisions = records.get(run.id) ?? [];
  return {
    mockupRevisions,
    mockupRedoable: redoableMockupOf(deps, run, mockupRevisions) !== undefined,
  };
}

// 実行の起動の記録から決まる欄。
function launchFactsOf(
  run: Run,
  launches: readonly RunLaunch[],
): Pick<
  ListedRun,
  | "claudeCodeVersions"
  | "models"
  | "modelMismatch"
  | "efforts"
  | "costBreakdown"
> {
  const running = run.result === "running";
  return {
    claudeCodeVersions: claudeCodeVersionsOf(launches),
    models: modelsOfLaunches(launches),
    modelMismatch: hasModelMismatch(launches),
    efforts: effortsOfLaunches(launches, running),
    costBreakdown: costBreakdownOf(launches, { costUsd: run.costUsd, running }),
  };
}

// 1つの文書(要件か設計)の、実行ごとの見え方。文書と、やり直しの注文と、やり直された印である。
function gateViewOf<D>(
  run: Run,
  documents: ReadonlyMap<string, D>,
  redos: ReadonlyMap<string, GateRedo>,
  redoneRunIds: ReadonlySet<string>,
) {
  const redo = redos.get(run.id);
  return {
    document: valueOf(documents, run.id),
    redo: redo === undefined ? null : { note: redo.note, entry: redo.entry },
    redone: redoneRunIds.has(run.id),
  };
}

export type ListRuns = (workItemId: string) => readonly ListedRun[] | undefined;

// 依頼が運んだ指摘の、この実行での直し方の状態。後の実行に持ち越した指摘も、ここでは、この実行がどうしたかを言う。
// コミットを足さない終わり方(`noCommitEndings`)のない成功は、push したとみなす。`fixed` になるのは、直したという答えがあるときだけで、その実行は、push したか、この終わり方を持つ。
function findingStatusesOf(
  request: ChangeRequest,
  run: Pick<Run, "result">,
  endedWithoutCommit: boolean,
): ReadonlyMap<string, FindingFixStatus> {
  return new Map(
    request.entries.flatMap((entry) => {
      if (!isFindingEntryKind(entry.kind)) return [];
      const judgement = judgeFindingFix([
        {
          requestId: request.id,
          requestedAt: request.requestedAt,
          request: "started",
          fixRun: { result: run.result, pushed: !endedWithoutCommit },
          reply: entry.reply,
        },
      ]);
      return judgement === null ? [] : [[entry.id, judgement.status] as const];
    }),
  );
}

/**
 * タスクの実行を返すユースケースを作る。
 *
 * PR がマージされずに閉じられた実行には `prClosed` を立てる。画面が、閉じた理由を選ぶ並びを置くため。
 * コミットを足さずに成功で終えた修正の実行には、終わり方(`noCommitEnding`)を添える。画面が、回の印を終わり方で決めるため。
 * 修正の実行には、始めた依頼の中身と依頼した時刻(`changeRequest`)を添える。画面が、実行ごとに何を頼んだかを出すため。
 *
 * 修正の実行の依頼には、GitHub への返信の投稿の記録(`posts`、`notice`)を添える。画面と CLI が、返信の下に、1行の状態を出すため。
 * レビューの実行には、GitHub への投稿の状態と、読んだ場所の確かめ(`reviewPost`)を添える。画面と CLI が、結果の下に、投稿の状態を出すため。
 * レビューの実行には、指摘を元のタスクに渡したか(`handoff`)も添える。画面と CLI が、結果の下に、1行で出すため。
 * 渡した指摘を直す修正の実行が push した実行には、再レビューの状態(`fixRereview`)も添える。同じ行に続けて出すため。
 * 指摘を渡した実行には、指摘ごとの直し方の状態(`findingFixes`)も添える。画面と CLI が、結果の指摘の横に出すため。
 * PR 前のレビューの記録(`prePrReviews`)は、実行ごとに添える。画面と CLI が、実行の回に、結果と指摘を出すため。
 * 起動が使った claude の版(`claudeCodeVersions`)は、実行ごとに添える。画面と CLI が、実行の回に出し、版が変わったことに気づけるようにするため。
 * 動いたモデル(`models`)と、頼んだモデルとの食い違い(`modelMismatch`)と、effort の組(`efforts`)も、同じ理由で、実行ごとに添える。
 * 費用の内訳(`costBreakdown`)も添える。CLI が、実行の行の下に、工程ごとの費用を出すため。
 * 要件(`requirements`)と設計(`design`)も、実行ごとに添える。画面と CLI が、実行の回に、文書を出すため。
 * 設計の反証の記録(`designRefutation`)も添える。画面と CLI が、設計の後に、反論と答えを出すため。
 * 文書のやり直しは、足された実行に人の注文(`requirementsRedo`、`designRedo`)を、終えた実行に印(`requirementsRedone`、`designRedone`)を添える。画面が、回の見出しと注文を出すため。
 * 文書の門で止めた実行には、もう1回やり直しを頼めるか(`requirementsRedoable`、`designRedoable`)も添える。画面が、やり直しの操作を出すかを決めるため。
 * 画面のモックアップの直しの記録(`mockupRevisions`)と、直しを頼めるか(`mockupRedoable`)も添える。画面と CLI が、設計の後に、直しの結果を出すため。
 * 設計の門で止めた実行には、要件のやり直しを頼めるときの、要件の指紋(`requirementsRedoDigestAtDesign`)も添える。門をまとめた流れの要件は、承認がない。画面が、設計の確認に、要件からやり直す操作を出すため。
 * 操作の録画の記録(`screenRecording`)も、実行ごとに添える。画面が、実行の回に、録画か、録れなかった理由を出すため。
 * 画面の撮影の記録(`screenshots`)も、実行ごとに添える。画面が、実行の回に、見本と並べた画像か、撮れなかった理由を出すため。
 * 入力待ちの止まりは、止まった実行(`inputRequest`)と、続きの実行(`continuesInputRequest`)に添える。画面と CLI が、止まった回の印と、続きの回が受けた補足を出すため。
 *
 * @param deps 実行の保存先と、修正依頼の保存先と、返信の投稿の記録と、レビューの投稿の記録と、指摘を渡す判断と、修正の後の再レビューの判断と、起動の記録と、操作の録画の記録と、画面の撮影の記録と、設定と、入力待ちの止まりの保存先と、タスクの保存先と、止まった後に自分で再開する実行と、時計。タスクの保存先は、タスクがあるかを確かめるのに使う。
 * @returns タスクの実行を、新しい順に返す関数。タスクがないか、削除してあれば `undefined` を返す。
 */
export function createListRuns(deps: {
  readonly runs: Pick<
    RunRepository,
    "listByWorkItem" | "closedPullRequestRunIds" | "noCommitEndings"
  >;
  readonly changeRequests: Pick<
    ChangeRequestRepository,
    "listStartedByWorkItem"
  >;
  readonly posts: Pick<ReplyPostStore, "listByWorkItem">;
  readonly reviewPosts: Pick<
    ReviewPostStore,
    "listByWorkItem" | "findRequestable"
  >;
  readonly handoffs: Pick<ReviewHandoffStore, "listByWorkItem">;
  readonly prePrReviews: Pick<
    PrePrReviewRepository,
    "listByWorkItem" | "listFixesByWorkItem"
  >;
  readonly runLaunches: Pick<RunLaunchRepository, "listByWorkItem">;
  readonly runRecordings: Pick<RunRecordingRepository, "listByWorkItem">;
  readonly runScreenshots: Pick<RunScreenshotsRepository, "findByRun">;
  readonly runRequirements: Pick<
    RunRequirementsRepository,
    "listByWorkItem" | "findByRun" | "findLatestOfFlow"
  >;
  readonly requirementsRedos: Pick<
    GateRedoRepository,
    "listByWorkItem" | "listInFlow"
  >;
  readonly runDesigns: Pick<
    RunDesignRepository,
    "listByWorkItem" | "findByRun" | "findLatestOfFlow"
  >;
  readonly designRefutations: Pick<
    DesignRefutationRepository,
    "listByWorkItem"
  >;
  readonly designRedos: Pick<
    GateRedoRepository,
    "listByWorkItem" | "listInFlow"
  >;
  readonly fixRereviews: Pick<FixRereviewStore, "listByWorkItem">;
  readonly threadResolves: Pick<ReviewThreadResolveStore, "listByWorkItem">;
  readonly findingFixes: Pick<FindingFixProgress, "findingsOf">;
  readonly fixRereviewWaits: Pick<FixRereviewWaits, "reasonOf">;
  readonly mockupRevisions: Pick<MockupRevisionRepository, "listByWorkItem">;
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly inputRequests: Pick<InputRequestRepository, "listByWorkItem">;
  readonly workItems: Pick<WorkItemRepository, "findById">;
  /** ファクトリーが止まった後に、自分で再開する実行。画面が、再開を求めない文を出すのに使う。 */
  readonly stopResumes: StopResumes;
  readonly clock: Clock;
}): ListRuns {
  return (workItemId) => {
    const item = deps.workItems.findById(workItemId);
    if (item === undefined) return undefined;
    const closed = deps.runs.closedPullRequestRunIds(workItemId);
    const endings = deps.runs.noCommitEndings(workItemId);
    const requests = new Map(
      deps.changeRequests
        .listStartedByWorkItem(workItemId)
        .flatMap((request) =>
          request.runId === null ? [] : [[request.runId, request] as const],
        ),
    );
    const recorded = deps.posts.listByWorkItem(workItemId);
    const reviewPosts = deps.reviewPosts.listByWorkItem(workItemId);
    const handoffs = deps.handoffs.listByWorkItem(workItemId);
    const prePrReviews = deps.prePrReviews.listByWorkItem(workItemId);
    const prePrFixes = deps.prePrReviews.listFixesByWorkItem(workItemId);
    const launches = deps.runLaunches.listByWorkItem(workItemId);
    const recordings = deps.runRecordings.listByWorkItem(workItemId);
    const requirements = deps.runRequirements.listByWorkItem(workItemId);
    const requirementsRedos = deps.requirementsRedos.listByWorkItem(workItemId);
    const requirementsRedone = new Set(
      [...requirementsRedos.values()].map((redo) => redo.previousRunId),
    );
    const designs = deps.runDesigns.listByWorkItem(workItemId);
    const refutations = deps.designRefutations.listByWorkItem(workItemId);
    const designRedos = deps.designRedos.listByWorkItem(workItemId);
    const mockupRevisions = deps.mockupRevisions.listByWorkItem(workItemId);
    const designRedone = new Set(
      [...designRedos.values()].map((redo) => redo.previousRunId),
    );
    const fixRereviews = deps.fixRereviews.listByWorkItem(workItemId);
    const threadResolves = deps.threadResolves.listByWorkItem(workItemId);
    const { pullRequestReview, pullRequestReviewPosting, rereviewLimit } =
      deps.settings.get();
    const nowMs = deps.clock.now().getTime();
    // 1つの実行に、止まりは1つ、続きとして始まる止まりも1つまでである。
    const stops = deps.inputRequests.listByWorkItem(workItemId);
    const stoppedAt = new Map(stops.map((stop) => [stop.runId, stop] as const));
    const continuedFrom = new Map(
      stops.flatMap((stop) =>
        stop.continuationRunId === null
          ? []
          : [[stop.continuationRunId, stop] as const],
      ),
    );
    const listed = deps.runs.listByWorkItem(workItemId);
    const ownRunIds = new Set(listed.map((run) => run.id));
    const resuming = deps.stopResumes();
    // 人が投稿を頼める候補。頼みを受ける側と、同じ関数と同じ候補で決める。
    const candidate = deps.reviewPosts.findRequestable(workItemId);
    const standing = requestStandingOf(candidate, deps.settings.get());
    return listed.map((run) => {
      const request = requests.get(run.id);
      const stopped = stoppedAt.get(run.id);
      const continued = continuedFrom.get(run.id);
      const reviewed = reviewPosts.get(run.id);
      const requirementsGate = gateViewOf(
        run,
        requirements,
        requirementsRedos,
        requirementsRedone,
      );
      const designGate = gateViewOf(run, designs, designRedos, designRedone);
      // やり直しを頼める門は、頼みを受ける側(`createRedoGateDocument`)と、同じ関数で決める。
      const pattern = patternOfRun(run, item.kind);
      const combined = combinesGates(pattern, item.patternChosenBy ?? null);
      const requirementsRedoGate = redoableGateOf(
        deps,
        run,
        pattern,
        "requirements",
        combined,
      );
      const designRedoGate = redoableGateOf(
        deps,
        run,
        pattern,
        "design",
        combined,
      );
      return {
        ...run,
        prClosed: closed.has(run.id),
        stopResume: resuming.get(run.id) ?? "none",
        reviewPost:
          reviewed === undefined
            ? null
            : {
                ...reviewed,
                enabled: pullRequestReview && pullRequestReviewPosting,
                draftUnwatched:
                  reviewed.post?.state === "posted_draft" &&
                  nowMs - reviewed.post.updatedAt.getTime() >
                    REVIEW_DRAFT_WATCH_MS,
                postRequest:
                  candidate?.runId === run.id ? standing : "unavailable",
                reviewOn: pullRequestReview,
                rereviewLimit,
                // 解決を試す期間は、再レビューを送ってから数える。送っていなければ、解決は試さないので、期間の外とする。
                threadResolves: countThreadResolves(
                  threadResolves.get(run.id) ?? [],
                  reviewed.post?.state === "posted" &&
                    nowMs - reviewed.post.updatedAt.getTime() <= POST_WINDOW_MS,
                ),
                // 頼んだ投稿は、確認待ちの間だけ、書かれる。完了にしたタスクと、再レビューを待つタスクでは、頼みは取り下げたものとして扱う。
                requested:
                  reviewed.requested &&
                  (reviewed.post !== null || item.status === "reported"),
              },
        handoff: valueOf(handoffs, run.id),
        prePrReviews: (prePrReviews.get(run.id) ?? []).map((review) => ({
          ...review,
          fix: finishedFixOf(prePrFixes.get(run.id) ?? [], review.headSha),
        })),
        ...launchFactsOf(run, launches.get(run.id) ?? []),
        requirements: requirementsGate.document,
        requirementsRedo: requirementsGate.redo,
        requirementsRedone: requirementsGate.redone,
        requirementsRedoable:
          requirementsRedoGate?.pauseReason ===
          GATE_DOCUMENTS.requirements.reviewReason,
        requirementsRedoDigestAtDesign:
          requirementsRedoGate?.pauseReason ===
          GATE_DOCUMENTS.design.reviewReason
            ? requirementsRedoGate.digest
            : null,
        design: designGate.document,
        designRefutation: valueOf(refutations, run.id),
        designRedo: designGate.redo,
        designRedone: designGate.redone,
        designRedoable: designRedoGate !== undefined,
        ...mockupRevisionFactsOf(deps, run, mockupRevisions),
        screenRecording: listedRecording(recordings.get(run.id)),
        screenshots: listedScreenshots(
          deps.runScreenshots.findByRun(run.id),
          ownRunIds,
        ),
        findingFixes:
          handoffs.get(run.id)?.outcome === "handed_off"
            ? deps.findingFixes.findingsOf(run.id)
            : [],
        fixRereview: listedFixRereview(
          fixRereviews.get(run.id),
          pullRequestReview,
          deps.fixRereviewWaits.reasonOf(run.id),
        ),
        noCommitEnding: valueOf(endings, run.id),
        inputRequest:
          stopped === undefined
            ? null
            : {
                id: stopped.id,
                state: inputOutcome(stopped),
                hasAgentMessage: stopped.agentMessage !== null,
              },
        continuesInputRequest:
          continued === undefined
            ? null
            : {
                id: continued.id,
                note: continued.note,
                entry: continued.answeredEntry,
              },
        changeRequest:
          request === undefined
            ? null
            : {
                entries: request.entries,
                requestedAt: request.requestedAt,
                findingStatuses: findingStatusesOf(
                  request,
                  run,
                  endings.has(run.id),
                ),
                posts: new Map(
                  recorded.flatMap((row) =>
                    row.requestId === request.id && row.entryId !== null
                      ? [[row.entryId, row.post] as const]
                      : [],
                  ),
                ),
                resolves: new Map(
                  recorded.flatMap((row) =>
                    row.requestId === request.id &&
                    row.entryId !== null &&
                    row.resolve !== null
                      ? [[row.entryId, row.resolve] as const]
                      : [],
                  ),
                ),
                notice:
                  recorded.find(
                    (row) =>
                      row.requestId === request.id && row.entryId === null,
                  )?.post ?? null,
              },
      };
    });
  };
}
