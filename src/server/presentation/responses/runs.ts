import { z } from "zod";

import type { ListedRun } from "@/server/application/list-runs";
import { autoReviewReasonLabel } from "@/server/domain/auto-review";
import type { ChangeSummary } from "@/server/domain/change-summary";
import { pushAllowedEntryOf } from "@/server/domain/ci-files";
import type { DecisionEntry } from "@/server/domain/decision-entry";
import type { RunDesign } from "@/server/domain/design";
import type { FinishedDesignRefutation } from "@/server/domain/design-refutation";
import {
  EXTENSION_RECORD_KINDS,
  EXTENSION_STAGES,
  type MergedExtensions,
} from "@/server/domain/extension";
import type {
  FixRereviewOutcome,
  FixRereviewWaitReason,
} from "@/server/domain/finding-fix-rereview";
import { answerTo } from "@/server/domain/gate-answers";
import { documentApproved } from "@/server/domain/gate-document";
import {
  readsVerdict,
  rereviewsLeft,
} from "@/server/domain/pull-request-review";
import { reviewFlagLabel } from "@/server/domain/review-flags";
import { isFinalReviewPost } from "@/server/domain/review-post";
import {
  toEntryResponse,
  toPostResponse,
} from "@/server/presentation/responses/change-requests";
import { resumesAtOf, toIsoOrNull } from "@/server/presentation/responses/time";

// 実行の拡張の記録。DB には JSON の文字列で持つので、読み戻して形を確かめてから返す。
// 種類と段の値は、domain の一覧から作る。値が増えても、ここを直さずに読める。
// 型は domain の記録に結ぶ。項目の名前や型が変わったら、ここが型検査で落ちる。値の増減は、型だけでは見つからない。
const extensionRecordSchema: z.ZodType<MergedExtensions["record"]> = z.array(
  z.object({
    kind: z.enum(EXTENSION_RECORD_KINDS),
    name: z.string(),
    stage: z.enum(EXTENSION_STAGES),
    sha: z.string().nullable(),
  }),
);

// 修正の後の再レビューの状態。待っているときだけ、「PR のレビュー」が切れているかと、待っている理由を持つ。
function toFixRereviewResponse(view: ListedRun["fixRereview"]): {
  readonly outcome: "pending" | FixRereviewOutcome;
  readonly reviewOff: boolean;
  readonly waiting: FixRereviewWaitReason | null;
} | null {
  if (view == null) return null;
  return view.kind === "pending"
    ? { outcome: "pending", reviewOff: !view.reviewOn, waiting: view.waiting }
    : { outcome: view.outcome, reviewOff: false, waiting: null };
}

// レビューの実行の、投稿の状態。読んだ場所は、読むだけの実行だけが確かめる。コードを動かせる実行は、確かめない(null)。
function toReviewPostResponse(view: ListedRun["reviewPost"]) {
  if (view === null) return null;
  const { post } = view;
  return {
    enabled: view.enabled,
    // 実行を始めたきっかけと、1つ前のレビューの版と、自動の再レビューをあと何回行えるか。画面と CLI が、再レビューの始まり方を伝える。
    trigger: view.trigger,
    followsHeadSha: view.followsHeadSha,
    rereviewsLeft: rereviewsLeft(view.replyStreak, view.rereviewLimit),
    rereviewLimit: view.rereviewLimit,
    // 投稿が書いた行のコメントの数。読み戻すまでは null。返信が再レビューを始めるのは行のコメントの下だけなので、画面と CLI が、回数を言うかを決める。
    lineComments: view.lineComments,
    // あとからの投稿を頼んである(まだ書いていないものを含む)か、今、頼めるか。画面と CLI が、投稿の行の文とボタンを決める。MCP の入口には出さない。
    requested: view.requested,
    // 頼んだ入口。画面と CLI が、MCP から頼んだ投稿の文を言い分ける。MCP の入口には出さない。
    requestedEntry: view.requestedEntry,
    // 再レビューが片づいたと判断した前の指摘のスレッドを、解決した結果。結果ごとの数である。画面と CLI が、1行にする。MCP の入口には出さない。
    threadResolves: view.threadResolves,
    // 「PR のレビュー」が入っているか。切れている間は、頼んだ投稿も書かれない。画面と CLI が、投稿の行の文を決める。
    reviewOn: view.reviewOn,
    requestable: view.postRequest === "requestable",
    readsCheck: view.mode === "read_only" ? readsVerdict(view.reads) : null,
    readCount: view.reads.reads,
    // PR が変えたファイルのうち、ファクトリーが差分を終わりまで返していないもの。数えられなければ null。画面が、結果の先頭に一覧を出す。
    // パスは、PR を書いた人が決めた文である。画面は、文字として出す。
    unreadFiles: view.unreadFiles,
    post:
      post === null
        ? null
        : {
            state: post.state,
            reason: post.reason,
            attempts: post.attempts,
            // もう試されないか。画面が、「N 回試して終えました。」と伝え、やり直せるときは「やり直す」でやり直せることを添える。
            final: isFinalReviewPost(post),
            url: post.url,
            draft: post.draft,
            status: post.status,
            // 下書きを、見張る長さを過ぎて、もう読み戻していないか。画面が、そう伝える。
            unwatched: view.draftUnwatched,
            updatedAt: post.updatedAt.toISOString(),
          },
  };
}

// 変更の要約は、種類に、人に見せる短い名前を添えて返す。名前は domain が種類から決める(`reviewFlagLabel`)。
export function toChangeSummaryResponse(summary: ChangeSummary | null) {
  return summary === null
    ? null
    : {
        ...summary,
        flags: summary.flags.map((flag) => ({
          ...flag,
          label: reviewFlagLabel(flag.kind),
        })),
      };
}

// 設計の反証の記録。反論と答えは、反証を終えた記録だけが持つ。ほかの記録では空にする。
// 反論と答えの文は、エージェントが書いた文。MCP の `get_work_item` には件数だけを出す。文は、確認を待つ間だけ `get_waiting_document` が返す。
function toRefutationResponse(refutation: FinishedDesignRefutation | null) {
  if (refutation === null) return null;
  const { outcome, reason, costUsd, activeMs } = refutation;
  const refuted = outcome === "refuted" ? refutation : undefined;
  return {
    outcome,
    reason,
    objections: refuted?.objections ?? [],
    // 受け取らなかった反論の、印と見出しと理由。
    dropped: refuted?.dropped ?? [],
    // 反論があるのに、答えを得られなかった理由。
    answerStop: refuted?.answerStop ?? null,
    costUsd,
    activeMs,
  };
}

// 人が答えて承認した設計の、問いと答え。1つも答えずに承認した設計では空で、画面は、決まっていない点を文のまま出す。
function answeredQuestions(
  design: RunDesign,
): readonly { readonly question: string; readonly answer: string | null }[] {
  const { answers = [], overview } = design;
  return documentApproved(design) && answers.length > 0
    ? (overview?.questions ?? []).map((question) => ({
        question: question.text,
        answer: answerTo(question, answers),
      }))
    : [];
}

// 要件か設計の、承認の欄。今の文書の指紋で承認したときだけ持つ。承認していないか、別の指紋の承認は、どちらも null。
// `approvedAt` は、人が「この要件で進める」「この設計で進める」を押した時刻である。
// `approvedEntry` は、承認した入口(`screen`、`phone`、`mcp`)で、入口を残す前の承認は null である。画面と `afktory show` が、MCP からの承認を見分ける。MCP の入口の結果には出さない。
function approvalFields(
  document: Parameters<typeof documentApproved>[0] & {
    readonly approvedAt: Date | null;
    readonly approvedEntry: DecisionEntry | null;
  },
) {
  const approved = documentApproved(document);
  return {
    approvedAt:
      approved && document.approvedAt !== null
        ? document.approvedAt.toISOString()
        : null,
    approvedEntry: approved ? document.approvedEntry : null,
  };
}

// 実行の設計を、設計の確認で頼めるやり直しと、反証の記録と合わせて返す。
function toDesignResponse(run: ListedRun) {
  const { design } = run;
  return design === null
    ? null
    : {
        summary: design.summary,
        approach: design.approach,
        files: design.files,
        openQuestions: design.openQuestions,
        // 影響の範囲と節を記録する前の設計は、null である。
        details: design.details ?? null,
        // 承認の判断に使うこと。取り返しがつかないこと、人がすること、やらないこと、採らなかった案で、どの文も、エージェントが書いた文。欄を足す前の設計は、null である。MCP の `get_work_item` には出さない。確認を待つ間だけ `get_waiting_document` が返す。
        decision: design.decision ?? null,
        digest: design.digest,
        costUsd: design.costUsd,
        activeMs: design.activeMs,
        createdAt: design.createdAt.toISOString(),
        ...approvalFields(design),
        // 設計の確認で、人がもう1回、設計のやり直しを頼めるか。上限に達していると false。画面が、操作を出すかを決める。
        redoable: run.designRedoable,
        // 設計の分ける案。サブタスク(題、説明、受け持つ受け入れ条件の番号、順番、ブロック元の順番)と、分けない理由。サブタスクの題と説明と、分けない理由は、エージェントが書いた文。案の欄のない設計は null。MCP の `get_work_item` には、案があることとサブタスクの数だけを出す。案の文は、確認を待つ間だけ `get_waiting_document` が返す。
        split:
          design.split === undefined
            ? null
            : {
                // サブタスクは、domain の `DesignChild` の欄だけを持つので、そのまま渡す。
                children: design.split.children,
                noSplitReason: design.split.noSplitReason,
              },
        // 人が確かめるための要点。文は、エージェントが書いた文。まとめていない設計は null。MCP の `get_work_item` には出さない。確認を待つ間、問いだけを `get_waiting_document` が返す。
        overview: design.overview ?? null,
        // 要点の問いと、人が承認と一緒に答えた答え。要点の問いの順。答えていない問いの答えは null。承認の前は空。答えは、人が書いた文か、エージェントが書いた選択肢。MCP の入口には出さない。
        answers: answeredQuestions(design),
        // 画面のモックアップを作った結果と、作らなかった理由。HTML は、別の入口(`/mockup`)で返す。画面を変えない設計は null。
        // 理由は、`not_needed` のときだけ、エージェントが書いた文。MCP の `get_work_item` には出さない。確認を待つ間だけ `get_waiting_document` が返す。
        mockup: design.mockup ?? null,
        // 今の見本の版。人が直させた見本に替わると、その直しの番号になる。最初の見本と、見本のない設計は0。画面が、見本を読み直すかを決める。
        mockupVersion: design.mockupVersion ?? 0,
        // 設計の確認で、人が見本の直しを頼めるか。画面が、操作を出すかを決める。
        mockupRedoable: run.mockupRedoable,
        // 反証より前に書いた設計は、記録がないので null。反論がなかったこととは違う。
        refutation: toRefutationResponse(run.designRefutation),
      };
}

// 人が頼んだ見本の直し。頼んだ番号の順。場所は、番号と文と見出しだけを返す。要素の断片は、エージェントに渡すためのものである。
function toMockupRevisionResponse(
  revision: ListedRun["mockupRevisions"][number],
) {
  return {
    number: revision.number,
    // 注文と、それを送った入口。`mcp` は、利用者が判断を任せたエージェントの注文である。
    note: revision.note,
    entry: revision.entry,
    // 注文が指す場所。文と見出しは、エージェントが書いた見本から来る。読み戻せなければ null。
    places:
      revision.places?.map(({ number, label, heading }) => ({
        number,
        label,
        heading,
      })) ?? null,
    // 結果と、直さなかった理由。まだ終えていなければ null。理由は、`declined` のときだけ、エージェントが書いた文。
    result: revision.result,
    costUsd: revision.costUsd,
    activeMs: revision.activeMs,
    requestedAt: revision.requestedAt.toISOString(),
    finishedAt: toIsoOrNull(revision.finishedAt),
  };
}

// 拡張の記録は、JSON の文字列ではなく、読み戻した値で返す。画面が読み直さずに使えるようにするため。
// タスクの ID は、パスで指したものなので返さない。
export function toRunResponse(run: ListedRun) {
  return {
    id: run.id,
    attempt: run.attempt,
    repository: run.repository,
    branch: run.branch,
    startSha: run.startSha,
    phase: run.phase,
    // 実行が通った工程のパターン。画面が、回ごとに段階の並びを作る。記録のない古い実行は null(種別の既定)。
    pattern: run.pattern ?? null,
    fixCount: run.fixCount,
    result: run.result,
    failureKind: run.failureKind,
    // 要件か設計の工程を止めた上限。額は持たない。MCP の入口には出さない。
    limitStop: run.limitStop ?? null,
    failureDetail: run.failureDetail,
    failedCheck: run.failedCheck,
    startedAt: run.startedAt.toISOString(),
    finishedAt: toIsoOrNull(run.finishedAt),
    activeMs: run.activeMs,
    costUsd: run.costUsd,
    sessionId: run.sessionId,
    prNumber: run.prNumber,
    prUrl: run.prUrl,
    pauseReason: run.pauseReason,
    // 「再開」を押した時刻は、画面では押したかどうかだけを使う。
    resumeRequested: run.resumeRequestedAt !== null,
    pausedMs: run.pausedMs,
    resumesAt: resumesAtOf(run),
    // ファクトリーが止まった後に、自分で再開するか。真なら、利用者に再開を求めない文を出す。
    stopResume: run.stopResume,
    extensions:
      run.extensions === null
        ? null
        : extensionRecordSchema.parse(JSON.parse(run.extensions)),
    // 実行のコマンドを動かした場所。決まる前に終わった実行と、記録のない古い実行は null。CLI が出す。画面と MCP の入口には出さない。
    placeKind: run.placeKind,
    // 実行の起動が使った claude の版。使った順で、重ねない。ファクトリーが `system/init` から読み、版の形を確かめた値で、エージェントの文ではない。画面と CLI と MCP の入口が出す。
    claudeCodeVersions: run.claudeCodeVersions,
    // 実行の起動で動いたモデルの完全な名前。使った順で、重ねない。ファクトリーが `system/init` と `result` から読み、名前の形を確かめた値で、エージェントの文ではない。画面と CLI と MCP の入口が出す。
    models: run.models,
    // 頼んだモデルと違う系統のモデルだけが動いた起動が、1つでもあるか。分からない起動は数えない。
    modelMismatch: run.modelMismatch,
    // 頼んだ effort(`requested`)と、実際に使われた effort(`actual`)の組。起動した順(1つの起動の中では、費用の高い順)で、重ねない。`pending` は、起動の終わりを待っていて、実際の値が後で分かりうるか。実際の値は、エージェントの実行が送った記録から読み、名前の形を確かめた値である。画面と CLI が、モデルの隣に出す。MCP の入口には出さない。
    efforts: run.efforts,
    // 実行の費用の、工程ごとの内訳。`steps` は最初に起動した順の工程で、`label` は起動の名前(工程名は `launchLabelOf` が決める)、`parts` はモデルと effort の組ごとの費用。`unrecordedUsd` は、内訳に記録のない分。金額の null は、記録がないこと。モデルと effort の名前は、エージェントの実行が送った記録から読み、形を確かめた値である。集計を持つ起動がなければ null。CLI が、実行の行の下に出す。MCP の入口には出さない。
    costBreakdown: run.costBreakdown,
    closeReason: run.closeReason,
    // PR を閉じて中止かやり直しにした入口。画面と CLI が、MCP から閉じた回に1行を添える。MCP の入口には出さない。
    closeEntry: run.closeEntry,
    // 止めたコミットの push を許した入口。画面と CLI が、MCP から許した回に1行を添える。MCP の入口には出さない。
    pushAllowedEntry: pushAllowedEntryOf(run),
    // 画面が、閉じた理由を選ぶ並びを置く回を決める。
    prClosed: run.prClosed,
    // コミットを足さずに成功で終えた実行の終わり方。画面が、修正の実行の印を終わり方で決める。
    noCommitEnding: run.noCommitEnding,
    // 実行が、既定のブランチを取り込んだか。準備を終えるまでは偽。頼まれていない解消を載せた実行と、落ちた CI の修正のために取り込んだ実行(衝突がないこともある)も真になる。画面と CLI が、1行で出す。
    resolvesConflict: run.conflictHeadSha !== null,
    // 修正の実行は、PR を作った実行を指す。PR を作る実行は null。
    originRunId: run.originRunId,
    // 調査報告(概要、結論、確かめていないこと、次の一手、調査内容)。エージェントが書いた文なので、画面と CLI は、安全に出す。調査の流れの、成功した実行だけが持つ。一覧の行と MCP の入口の `get_work_item` には、出さない(確認を待つ報告は、任せる間は `get_waiting_result` が返す)。
    report: run.report,
    // 報告が保存されているのに、読み戻せなかったか。画面が、「まだありません」とは別の文を出す。
    reportUnreadable: run.reportUnreadable,
    // レビュー報告(概要、指摘、確かめていないこと、確かめたこと、方式と先頭のコミット、再レビューの前の指摘ごとの結果)。エージェントが書いた文なので、画面と CLI は、平文で出す。レビューの流れの、成功した実行だけが持つ。一覧の行と MCP の入口の `get_work_item` には、出さない(確認を待つ報告は、任せる間は `get_waiting_result` が返す)。
    reviewReport: run.reviewReport,
    // レビュー報告が保存されているのに、読み戻せなかったか。画面が、「まだありません」とは別の文を出す。
    reviewReportUnreadable: run.reviewReportUnreadable,
    // レビューの実行の、GitHub への投稿の状態と、読んだ場所の確かめ。画面と CLI が、結果の下に出す。レビューの実行でなければ null。
    reviewPost: toReviewPostResponse(run.reviewPost),
    // 投稿の状態を表す語だけ。MCP の入口には、この語だけを出す。投稿の記録がなければ null。
    reviewPostState: run.reviewPost?.post?.state ?? null,
    // push した変更の大きさと、注意が必要な変更の種類(`label` は、種類の短い名前)。画面の状況のタブの回と、離席の要約と、`afktory show` が読む。残していない実行は null。
    changeSummary: toChangeSummaryResponse(run.changeSummary),
    // PR を作った実行が、PR 後のレビューを自動で頼んだ理由(`code` は鍵、`reason` は日本語の短い名前)。ファクトリーが固定の決まりで決めた値である。`afktory show` が読む。画面は、頼んだレビューへのリンクだけを出す。頼んでいない実行は null。
    autoReview:
      run.autoReviewReasons === null
        ? null
        : {
            reasons: run.autoReviewReasons.map((code) => ({
              code,
              reason: autoReviewReasonLabel(code),
            })),
          },
    // レビューの実行の、指摘を元のタスクの修正に渡す判断(`handed_off`か、渡さなかった理由)と、報告の指摘の件数。画面と CLI が、結果の下に1行で出す。判断していない実行は null。MCP の入口には出さない。
    handoff:
      run.handoff === null
        ? null
        : {
            outcome: run.handoff.outcome,
            findingCount: run.handoff.findingCount,
          },
    // 渡した指摘それぞれの、直し方の状態(`fixing`、`fixed`、`declined`、`failed`)。`reason` は、見送った指摘に、修正の実行が書いた理由。エージェントが書いた文なので、画面と CLI は、安全に出す。渡していない実行と、状態を言えない指摘は含めない。画面と CLI が、結果の指摘の横に出す。MCP の入口には出さない。
    findingFixes: run.findingFixes ?? [],
    // 渡した指摘を直す修正の実行が push した後の、再レビューの状態。`outcome` は、待っているとき(`pending`)、始めたとき(`started`)、始めなかった理由。画面と CLI が、指摘を渡した1行の次に出す。`reviewOff` は、待っている間に「PR のレビュー」が切れているか。渡していない実行と、修正の実行がまだ push していない実行は null。MCP の入口には出さない。
    fixRereview: toFixRereviewResponse(run.fixRereview),
    // PR 前のレビューの記録。記録した順で、新しいものが最後。`forcedReason` は、設定が切れていたのに対象にした理由(`PRE_PR_REVIEW_FORCED_REASONS`)。設定が理由なら null。`report` は、レビューした記録だけが持つ、エージェントが書いた報告(`reviewReport` と同じ形)。画面と CLI は、安全に出す。MCP の入口には、件数だけを出す。`fix` は、その指摘を直した結果(コミットを残したか、残さなかった理由、指摘ごとの扱いと、エージェントが書いた理由)。直しの途中と、直しの記録のないコミットは null。`reply` は、エージェントが書いた文なので、画面と CLI は、安全に出す。MCP の入口には、件数だけを出す。
    prePrReviews: run.prePrReviews.map((review) => ({
      headSha: review.headSha,
      outcome: review.outcome,
      reason: review.reason,
      report: review.report,
      costUsd: review.costUsd,
      activeMs: review.activeMs,
      forcedReason: review.forcedReason,
      createdAt: review.createdAt.toISOString(),
      fix:
        review.fix === null
          ? null
          : {
              outcome: review.fix.outcome,
              reason: review.fix.reason,
              fixedHeadSha: review.fix.fixedHeadSha,
              // 指摘ごとの扱い。報告の指摘と同じ並び。`reply` は、エージェントが書いた理由。直せなかった指摘(`unfixed`)は、理由を持たない。
              findings: review.fix.findings.map((finding) => ({
                status: finding.status,
                reply: finding.status === "unfixed" ? null : finding.reply,
              })),
              costUsd: review.fix.costUsd,
              activeMs: review.fix.activeMs,
            },
    })),
    // 要件の段階の要件。`summary` と `acceptanceCriteria` と `constraints` と `outOfScope` と `openQuestions` は、エージェントが書いた文。`digest` は、内容の指紋で、人の承認を内容に結ぶ値。要件の段階を通らない実行と、要件を記録していない実行は null。画面と CLI は、安全に出す。MCP の入口には、あることと費用と時間だけを出す。
    requirements:
      run.requirements === null
        ? null
        : {
            summary: run.requirements.summary,
            acceptanceCriteria: run.requirements.acceptanceCriteria,
            constraints: run.requirements.constraints,
            outOfScope: run.requirements.outOfScope,
            openQuestions: run.requirements.openQuestions,
            digest: run.requirements.digest,
            costUsd: run.requirements.costUsd,
            activeMs: run.requirements.activeMs,
            createdAt: run.requirements.createdAt.toISOString(),
            ...approvalFields(run.requirements),
            // 要件の確認で、人がもう1回、要件のやり直しを頼めるか。上限に達していると false。画面が、操作を出すかを決める。
            redoable: run.requirementsRedoable,
          },
    // 要件のやり直しで足された実行の、人の注文。人が書いた文。画面と CLI が、回に出す。やり直しで足された実行でなければ null。MCP の入口には出さない。
    requirementsRedo: run.requirementsRedo,
    // 人が要件のやり直しを頼んで、終えた実行か。画面と CLI が、回の結果の呼び名に使う。
    requirementsRedone: run.requirementsRedone,
    // 設計の確認で、人が要件のやり直しを頼めるときの、承認した要件の指紋。頼めなければ null。画面が、設計の確認に、要件からやり直す操作を出すかを決め、頼むときに送る。MCP の入口には出さない。
    requirementsRedoDigestAtDesign: run.requirementsRedoDigestAtDesign,
    // 設計の段階の設計。`summary` と `approach` と `files` と `openQuestions` は、エージェントが書いた文。`digest` は、内容の指紋で、人の承認を内容に結ぶ値。設計の段階を通らない実行と、設計を記録していない実行は null。画面と CLI は、安全に出す。MCP の入口には、あることと費用と時間だけを出す。
    design: toDesignResponse(run),
    // 設計のやり直しで足された実行の、人の注文。人が書いた文。画面と CLI が、回に出す。やり直しで足された実行でなければ null。MCP の入口には出さない。
    designRedo: run.designRedo,
    // 人が設計のやり直しを頼んで、終えた実行か。画面と CLI が、回の結果の呼び名に使う。
    designRedone: run.designRedone,
    // 人が頼んだ、画面のモックアップの直し。HTML は、別の入口(`/mockup`)で返す。画面と CLI が、設計の後に出す。頼んでいなければ空。MCP の入口には出さない。
    mockupRevisions: run.mockupRevisions.map(toMockupRevisionResponse),
    // 終えた操作の録画の、録ったコミット、録れたか、録れなかった理由の値。画面が、回の中身に、録画か理由の文を出す。録る条件に当たらなかった実行と、録っている途中の実行は null。録画の中身は、別のルートが返す。`afktory show` と MCP の入口には出さない。
    recording: run.screenRecording,
    // 終えた画面の撮影の、撮ったコミット、結果、撮れなかった理由の値、並べる見本を人が承認していたか、見本が親のタスクのものか、画面ごとの名前と、幅ごとの画像の有無。画面が、回の中身に、見本と画像か理由の文を出す。名前は、エージェントが書いた文なので、文字としてだけ出す。撮る条件に当たらなかった実行と、撮っている途中の実行は null。画像と見本は、別のルートが返す。`afktory show` と MCP の入口には出さない。
    screenshots: run.screenshots,
    // この実行が止まった入力待ちの止まりと、その行き先。画面と CLI が、止まった回の印に使う。止まらなかった実行は null。MCP の入口には出さない。
    inputRequest: run.inputRequest,
    // この実行が続きとして始まった止まりと、渡した補足(人か、任せたエージェントの文)。画面と CLI が、続きの回に補足を出す。続きの実行でなければ null。MCP の入口には出さない。
    continuesInputRequest: run.continuesInputRequest,
    // 修正の実行を始めた依頼。画面が、実行ごとに何を頼んだかを出す。
    changeRequest:
      run.changeRequest === null
        ? null
        : {
            entries: run.changeRequest.entries.map((entry) =>
              toEntryResponse(
                entry,
                run.changeRequest?.posts.get(entry.id),
                run.changeRequest?.resolves.get(entry.id),
                run.changeRequest?.findingStatuses.get(entry.id),
              ),
            ),
            requestedAt: run.changeRequest.requestedAt.toISOString(),
            // 失敗か中止で終わったときの、PR への知らせの投稿の状態。
            notice: toPostResponse(run.changeRequest.notice ?? undefined),
          },
  };
}
