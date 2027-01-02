import { AnimatePresence } from "motion/react";
import { useId } from "react";

import { StateSwap } from "@/client/components/state-swap";
import { WrappedText } from "@/client/components/wrapped-text";
import type {
  Run,
  WorkItemKind,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";
import {
  FailureBody,
  StopMessageLink,
} from "@/client/features/work-items/components/attempt-body-parts";
import {
  AttemptBody,
  AttemptHeader,
  AttemptItem,
  BodyPart,
} from "@/client/features/work-items/components/attempt-frame";
import {
  AttemptNote,
  AttemptReportNote,
  AttemptTitle,
} from "@/client/features/work-items/components/attempt-header-parts";
import { AttemptMeta } from "@/client/features/work-items/components/attempt-meta";
import {
  HumanNote,
  RequestContent,
} from "@/client/features/work-items/components/attempt-request-content";
import { CloseReasonPicker } from "@/client/features/work-items/components/close-reason-picker";
import { MockupRevisions } from "@/client/features/work-items/components/mockup-revisions";
import { PrePrReviews } from "@/client/features/work-items/components/pre-pr-reviews";
import { RunGateDocument } from "@/client/features/work-items/components/run-gate-document";
import { RunProgress } from "@/client/features/work-items/components/run-progress";
import { RunRecording } from "@/client/features/work-items/components/run-recording";
import { RunSandboxPart } from "@/client/features/work-items/components/run-sandbox-box";
import { RunScreenshots } from "@/client/features/work-items/components/run-screenshots";
import {
  criteriaOfDesign,
  recordedDocumentsOf,
} from "@/client/features/work-items/lib/gate-review";
import { CONTINUATION_MARK } from "@/client/features/work-items/lib/input-request";
import { attemptReportNote } from "@/client/features/work-items/lib/investigation-result";
import {
  attemptCautionLine,
  attemptFailureOf,
  attemptModelLine,
  attemptPostNote,
  attemptPullRequestOf,
  attemptRereviewLimitNote,
  attemptThreadResolveLines,
  attemptVersionLine,
  continuationNoteOf,
  isAttemptExpandable,
  redoNoteOf,
  stopMessageLinkOf,
} from "@/client/features/work-items/lib/run-attempts";
import { pausedRunHint } from "@/client/features/work-items/lib/run-labels";
import { mayUseSandbox } from "@/client/features/work-items/lib/run-sandbox";
import {
  runStagesOfRun,
  stageProgress,
} from "@/client/features/work-items/lib/run-stages";
import { closedOverMcpLines } from "@/shared/close-reason-text";
import {
  GATE_DOCUMENT_TEXTS,
  type GateDocument,
  redoNoteLabel,
} from "@/shared/gate-document-text";
import { inputNoteLabel } from "@/shared/input-request-text";
import { resolvesConflictLines } from "@/shared/pull-request-conflict-text";
import { runHandoffLine } from "@/shared/review-handoff-text";
import { pushAllowedOverMcpLines } from "@/shared/run-failure-text";
import {
  type ContinuationHold,
  isRevisionRun,
  revisionMarkOf,
  runResultLabelOf,
} from "@/shared/run-labels";

// 確認の節が、文書を開いて出している実行と、その文書。
export type GateShown = {
  readonly runId: string;
  readonly document: GateDocument;
};

// 回の見出しに添える、始めたきっかけの印。最初から進めた回には、付けない。
function titleMarkOf(run: Run) {
  if (isRevisionRun(run)) {
    return revisionMarkOf(run);
  }
  if (run.continuesInputRequest !== null) {
    return CONTINUATION_MARK;
  }
  if (run.requirementsRedo !== null) {
    return GATE_DOCUMENT_TEXTS.requirements.redoMark;
  }
  return run.designRedo === null
    ? undefined
    : GATE_DOCUMENT_TEXTS.design.redoMark;
}

// 中止した回に、やり直すと最初から進めることを伝えるか。
// 修正の実行を中止すると、タスクは確認待ちに戻る。やり直す操作はないので、伝えない。
// 要件か設計のやり直しで終えた回は、次の回が文書を書き直しているので、伝えない。
function restartsFromBeginning(run: Run): boolean {
  return (
    run.result === "canceled" &&
    !isRevisionRun(run) &&
    !run.requirementsRedone &&
    !run.designRedone
  );
}

// この回に渡したもの。修正の依頼の内容、入力を受けて続けた回の補足、要件か設計をやり直した回の注文。注文は、判断を任せたエージェントが MCP から送ったものもある。
function AttemptInput({ run }: { run: Run }) {
  const continuationNote = continuationNoteOf(run);
  const redoNote = redoNoteOf(run);
  return (
    <>
      {run.changeRequest !== null && (
        <div className="pt-3">
          <RequestContent
            entries={run.changeRequest.entries}
            notice={run.changeRequest.notice}
          />
        </div>
      )}
      {continuationNote !== undefined && (
        <div className="pt-3">
          <HumanNote
            heading={inputNoteLabel(run.continuesInputRequest?.entry)}
            note={continuationNote}
          />
        </div>
      )}
      {redoNote !== undefined && (
        <div className="pt-3">
          <HumanNote
            heading={redoNoteLabel(
              (run.requirementsRedo ?? run.designRedo)?.entry,
            )}
            note={redoNote}
          />
        </div>
      )}
    </>
  );
}

// 変えた画面の、操作の録画と画像。PR を作るか更新する直前に、録画、撮影の順に残すので、PR 前のレビューの下に、その順で置く。
function AttemptCaptures({ itemId, run }: { itemId: string; run: Run }) {
  return (
    <AnimatePresence initial={false}>
      {run.recording !== null && (
        <BodyPart key="recording">
          <RunRecording
            itemId={itemId}
            runId={run.id}
            attempt={run.attempt}
            recording={run.recording}
          />
        </BodyPart>
      )}
      {run.screenshots !== null && (
        <BodyPart key="screenshots">
          <RunScreenshots
            itemId={itemId}
            runId={run.id}
            screenshots={run.screenshots}
          />
        </BodyPart>
      )}
    </AnimatePresence>
  );
}

export function Attempt({
  itemId,
  itemKind,
  runs,
  run,
  newest,
  last,
  open,
  onToggle,
  fixLimit,
  itemStatus,
  stopReasonInBand,
  rereviewPending,
  continuationHold,
  currentPrUrl,
  originNumber,
  shownStopId,
  shownDocuments,
  now,
}: {
  itemId: string;
  itemKind: WorkItemKind;
  runs: readonly Run[];
  run: Run;
  newest: boolean;
  last: boolean;
  open: boolean;
  onToggle: (open: boolean) => void;
  fixLimit: number | undefined;
  itemStatus: WorkItemStatus;
  stopReasonInBand: boolean;
  rereviewPending: "reply" | "relabel" | "fix" | null | undefined;
  continuationHold: ContinuationHold | null;
  currentPrUrl: string | null;
  originNumber: number | null;
  shownStopId: string | null;
  shownDocuments: readonly GateShown[];
  now: number;
}) {
  const bodyId = useId();
  const pullRequest = attemptPullRequestOf(run, currentPrUrl);
  const failure = attemptFailureOf(run, newest, itemStatus, stopReasonInBand);
  const expandable = isAttemptExpandable(run, itemKind);
  const reportNote = attemptReportNote(
    { kind: itemKind, status: itemStatus, rereviewPending },
    runs,
    run.id,
  );
  const postNote = attemptPostNote(run, reportNote);
  const limitNote = attemptRereviewLimitNote(run, newest);
  const factLines = [
    ...resolvesConflictLines(run),
    ...closedOverMcpLines(run),
    ...pushAllowedOverMcpLines(run),
    ...attemptThreadResolveLines(run),
    attemptCautionLine(runs, run.id),
    attemptVersionLine(runs, run.id),
    attemptModelLine(run),
  ].filter((line) => line !== undefined);
  // 指摘を渡したかの一行は、ファクトリーが作った PR のレビュー(元のタスクを持つタスク)だけに出す。
  const handoffNote =
    originNumber === null
      ? null
      : runHandoffLine(run, { number: originNumber });
  return (
    <AttemptItem newest={newest} last={last}>
      <AttemptHeader
        expandable={expandable}
        open={open}
        onToggle={onToggle}
        bodyId={bodyId}
        pullRequest={pullRequest}
        reportNote={
          <>
            {reportNote !== undefined && reportNote !== "continued" && (
              <AttemptReportNote
                itemId={itemId}
                itemKind={itemKind}
                note={reportNote}
              />
            )}
            {postNote !== undefined && <AttemptNote text={postNote} />}
            {handoffNote !== null && <AttemptNote text={handoffNote} />}
            {limitNote !== undefined && <AttemptNote text={limitNote} />}
            {factLines.map((line) => (
              <AttemptNote key={line} text={line} />
            ))}
          </>
        }
        title={
          <AttemptTitle
            attempt={run.attempt}
            revisionMark={titleMarkOf(run)}
            result={runResultLabelOf(run)}
          />
        }
        meta={<AttemptMeta run={run} now={now} />}
      />
      {/* PR を閉じた回は、見出しの下に閉じた理由を選ぶ並びを置く。開けない回と、閉じた回でも選べるように、いつも見える所に置く。 */}
      {run.prClosed && (
        <CloseReasonPicker
          itemId={itemId}
          runId={run.id}
          recorded={run.closeReason}
        />
      )}
      {/* `aria-controls` の先は、閉じている間も残す。 */}
      {/* 進行中の回が成功して開けなくなったときも、中身は高さごと畳む。消えた瞬間に、下の回が跳ばないため。 */}
      <div id={bodyId}>
        <AttemptBody show={expandable && open}>
          {/* 段階の並びは、いつも先頭に置く。頼まれたことが長くても、どこまで進んだかを、見出しのすぐ下で読めるため。 */}
          <RunProgress
            progress={stageProgress(
              run,
              fixLimit,
              runStagesOfRun(itemKind, run),
            )}
          />
          {/* 結果ごとの中身は、それぞれ高さごと出し入れする。進行中の回が失敗したとき、下の回を一度に跳ばさないため。 */}
          {/* 失敗の理由と、一時停止と中止の文は、止まった段階のすぐ下に置く。ほかの中身を挟むと、どの段階で止まった訳かが、離れて読めなくなるため。 */}
          <AnimatePresence initial={false}>
            {failure !== undefined && (
              <BodyPart key="failure">
                <div className="flex flex-col gap-3">
                  <FailureBody failure={failure} />
                </div>
              </BodyPart>
            )}
            {/* 止まりの回は、止まった理由であるエージェントの最後の文を、作業ログで読むリンクを置く。入力待ちのカードが同じ文を出している間は、置かない。 */}
            {stopMessageLinkOf(run, shownStopId) && (
              <BodyPart key="stop-message">
                <StopMessageLink itemId={itemId} runId={run.id} />
              </BodyPart>
            )}
            {/* 一時停止と中止は、回の見出しの結果で伝わるので、ここでは続きから進むきっかけと、やり直したときのことだけを伝える。 */}
            {/* 一時停止の理由は、知らせの帯に出す。 */}
            {run.result === "paused" && (
              <BodyPart key="paused">
                {/* 「承認して進める」を押した後は文が替わるので、知らせの帯の文と同じく、その場で置き換える。 */}
                <StateSwap
                  as="p"
                  swapKey={pausedRunHint(run, continuationHold)}
                  className="text-note text-pretty text-muted-foreground"
                >
                  <WrappedText text={pausedRunHint(run, continuationHold)} />
                </StateSwap>
              </BodyPart>
            )}
            {restartsFromBeginning(run) && (
              <BodyPart key="canceled">
                <p className="text-note text-pretty text-muted-foreground">
                  <WrappedText text="やり直すと新しい回として最初から進めます。" />
                </p>
              </BodyPart>
            )}
          </AnimatePresence>
          {/* VM の様子は、今動いているもののことなので、段階の並びと止まった理由のすぐ下に置く。 */}
          <RunSandboxPart
            itemId={itemId}
            asks={mayUseSandbox(run, itemStatus, newest)}
          />
          <AttemptInput run={run} />
          <AnimatePresence initial={false}>
            {/* 要件と設計は、実装の前のことなので、PR 前のレビューより上に置く。 */}
            {/* 「要件の確認」「設計の確認」の節が同じ文書を開いて出している間は、閉じた行を重ねて出さない。承認して節が消えると、行が現れる。 */}
            {recordedDocumentsOf(run, shownDocuments).map((recorded) => (
              <BodyPart key={recorded.document}>
                <RunGateDocument
                  {...recorded}
                  itemId={itemId}
                  runId={run.id}
                  acceptanceCriteria={criteriaOfDesign(runs, run.id)}
                  now={now}
                />
              </BodyPart>
            ))}
            {run.mockupRevisions.length > 0 && (
              <BodyPart key="mockup-revisions">
                <MockupRevisions
                  revisions={run.mockupRevisions}
                  runResult={run.result}
                />
              </BodyPart>
            )}
            {run.prePrReviews.length > 0 && (
              <BodyPart key="pre-pr-review">
                <PrePrReviews reviews={run.prePrReviews} />
              </BodyPart>
            )}
          </AnimatePresence>
          <AttemptCaptures itemId={itemId} run={run} />
        </AttemptBody>
      </div>
    </AttemptItem>
  );
}
