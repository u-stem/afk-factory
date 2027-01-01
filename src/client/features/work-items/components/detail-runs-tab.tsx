import { AnimatePresence } from "motion/react";

import { HeightReveal } from "@/client/components/height-reveal";
import { WrappedText } from "@/client/components/wrapped-text";
import type {
  Run,
  WorkItemDetail,
} from "@/client/features/work-items/api/work-items-api";
import { CiFilesSection } from "@/client/features/work-items/components/ci-files-section";
import { CiRepairNotice } from "@/client/features/work-items/components/ci-repair-notice";
import { ConflictNotice } from "@/client/features/work-items/components/conflict-notice";
import { ChildrenSection } from "@/client/features/work-items/components/detail-children-section";
import {
  GateReviewSection,
  type OpensRedo,
} from "@/client/features/work-items/components/gate-review-section";
import { InputRequestCard } from "@/client/features/work-items/components/input-request-card";
import { IntakeNotice } from "@/client/features/work-items/components/intake-notice";
import { IssueChangeNotice } from "@/client/features/work-items/components/issue-change-notice";
import { IssueLeftoverNotice } from "@/client/features/work-items/components/issue-leftover-notice";
import { RunAttempts } from "@/client/features/work-items/components/run-attempts";
import { StallNotice } from "@/client/features/work-items/components/stall-notice";
import {
  useAcknowledgeIssueChangesAction,
  useDecideLeftoverIssueAction,
} from "@/client/features/work-items/hooks/use-item-action";
import type { CiFilesData } from "@/client/features/work-items/lib/ci-files-loader";
import {
  type BandFacts,
  bandOf,
  bandSaysFixLimit,
} from "@/client/features/work-items/lib/detail-band";
import { criteriaOfDesign } from "@/client/features/work-items/lib/gate-review";
import { shownInputRequest } from "@/client/features/work-items/lib/input-request";
import { issueChangeTakeInOf } from "@/client/features/work-items/lib/issue-change";
import type { CurrentPullRequest } from "@/client/features/work-items/lib/run-summary";
import { settingsTarget } from "@/client/features/work-items/lib/settings-link";
import {
  configIssueText,
  omittedConfigIssuesText,
} from "@/client/lib/config-issue-text";
import { extensionIssueText } from "@/client/lib/extension-issue-text";
import { ciRepairNotice } from "@/shared/ci-repair-text";
import { currentRunOf } from "@/shared/current-run";
import { type Gate, unapprovedRequirementsOf } from "@/shared/gate-review";
import { mockupRevisionProgressText } from "@/shared/mockup-revision-text";
import {
  PULL_REQUEST_CONFLICT_ASK_LABEL,
  pullRequestConflictNotice,
} from "@/shared/pull-request-conflict-text";
import { commentIntakeNotice } from "@/shared/request-entry-text";
import { failureAdviceOf } from "@/shared/run-failure-text";
import { bandShowsStopReason, continuationHoldOf } from "@/shared/run-labels";
import { shownStatusOf } from "@/shared/shown-status";

// 元の Issue の変化の知らせ。確認済みにする操作は、この部品が持つ。見せている変化の時刻を、操作に添える。
function IssueChangeSection({
  item,
  issue,
}: {
  item: WorkItemDetail;
  issue: NonNullable<WorkItemDetail["issue"]>;
}) {
  const acknowledge = useAcknowledgeIssueChangesAction(
    item.id,
    issue.changes?.latestAt ?? null,
  );
  return (
    <IssueChangeNotice
      changes={issue.changes}
      takeIn={issueChangeTakeInOf(item)}
      issueUrl={issue.url}
      ack={acknowledge}
    />
  );
}

// マージの後に残った元の Issue の知らせ。閉じるか残すかを選ぶ操作は、この部品が持つ。
function IssueLeftoverSection({
  item,
  issueUrl,
}: {
  item: WorkItemDetail;
  issueUrl: string;
}) {
  return (
    <IssueLeftoverNotice
      leftover={item.issueLeftover}
      issueUrl={issueUrl}
      close={useDecideLeftoverIssueAction(item.id, "close")}
      keep={useDecideLeftoverIssueAction(item.id, "keep")}
    />
  );
}

// 要件か設計の門で止めた実行の文書と「この要件で進める」「この設計で進める」。承認した後の読み直しで、高さごと消える。
function DocumentGate({
  item,
  runs,
  gate,
  requirements,
  onRedo,
  onRedoMockup,
  onRedoFromRequirements,
}: {
  item: WorkItemDetail;
  runs: readonly Run[];
  gate: Gate<Run> | undefined;
  requirements: ReturnType<typeof unapprovedRequirementsOf>;
  onRedo: OpensRedo;
  onRedoMockup: () => void;
  onRedoFromRequirements: OpensRedo | undefined;
}) {
  const mockupProgress = mockupRevisionProgressText(runs);
  return (
    <AnimatePresence initial={false}>
      {gate !== undefined && (
        <HeightReveal key="gate-review">
          <GateReviewSection
            itemId={item.id}
            gate={gate}
            requirements={requirements}
            judgedHardToUndo={item.patternHardToUndo}
            acceptanceCriteria={criteriaOfDesign(runs, gate.run.id)}
            onRedo={onRedo}
            onRedoMockup={onRedoMockup}
            onRedoFromRequirements={onRedoFromRequirements}
          />
        </HeightReveal>
      )}
      {/* モックアップの直しを頼んでから終わるまで、確認の節の代わりに出す。確認の節は、直しが終わると戻る。 */}
      {gate === undefined && mockupProgress !== undefined && (
        <HeightReveal key="mockup-progress">
          <p
            role="status"
            className="pb-9 text-sm text-pretty text-muted-foreground"
          >
            <WrappedText text={mockupProgress} />
          </p>
        </HeightReveal>
      )}
    </AnimatePresence>
  );
}

// 状況のタブの本文。進まない理由の帯と、止まったタスクへの知らせ、文書の確認、サブタスク、実行の回を、上から並べる。
export function DetailRunsTab({
  item,
  runs,
  facts,
  gate,
  pullRequest,
  ciFiles,
  fixLimit,
  now,
  toggled,
  onToggle,
  onRedo,
  onRedoMockup,
  onRedoFromRequirements,
}: {
  item: WorkItemDetail;
  runs: readonly Run[];
  /** 知らせの帯の文を決める事実(`bandFactsOf`)。 */
  facts: BandFacts;
  /** 要件か設計の確認を待っている実行。あれば、その回の文書の閉じた行は出さない。 */
  gate: Gate<Run> | undefined;
  pullRequest: CurrentPullRequest | undefined;
  /** 「ワークフローの変更」の節に出すもの。出さないときは null。 */
  ciFiles: CiFilesData | null;
  fixLimit: number | undefined;
  now: number;
  /** 人が開閉した回。 */
  toggled: ReadonlyMap<string, boolean>;
  onToggle: (runId: string, open: boolean) => void;
  /** 「要件をやり直す」「設計をやり直す」を押したときに、ダイアログを開く。 */
  onRedo: OpensRedo;
  /** 「モックアップを直す」を押したときに、ダイアログを開く。 */
  onRedoMockup: () => void;
  /** 「要件からやり直す」を押したときに、ダイアログを開く。要件からやり直せないときは undefined。 */
  onRedoFromRequirements: OpensRedo | undefined;
}) {
  const { text: stallText, label: stallLabel } = bandOf(item, facts, now);
  // 設計の確認が、設計と一緒に承認する要件。要件と設計の門をまとめた流れだけが持つ。
  const requirements = unapprovedRequirementsOf(runs, gate);
  // 帯が、直しの上限に達したことを言うときは、入力待ちのカードが、同じ回数の行を重ねない。
  const fixLimitInBand = bandSaysFixLimit(facts, now);
  // 帯が、入力待ちの止まった理由を言うときだけ、一番新しい回の詳細から、ファクトリーの最初の文を省く。帯と同じ決め方を使う。
  const stopReasonInBand = bandShowsStopReason(facts);
  // 設定のファイルか拡張リポジトリが壊れているときだけ、知らせの帯の文の下に、誤りの場所を並べる。並べきれない分は、数を最後の行に出す。
  // 同時に壊れて持つことはない。着手の確かめが、設定のファイルを先に確かめるため。
  const configIssueItems = [
    ...(item.configIssues?.items ?? []).map(configIssueText),
    ...(item.extensionIssues?.items ?? []).map(extensionIssueText),
  ];
  const omittedIssuesText = omittedConfigIssuesText(
    (item.configIssues?.omitted ?? 0) + (item.extensionIssues?.omitted ?? 0),
  );
  // 設定の画面で解く印(`settingsTarget`)のときだけ、知らせの帯から、そのプロダクトの設定の画面の、リポジトリの行へ移れるようにする。設定のファイルがないことと、使えない理由は、そこで見るため。
  const target = settingsTarget(item);
  return (
    <>
      {/* タスクが進まない理由。説明のタブはタスクの中身を持つので、進み具合と同じ状況のタブにだけ出す。 */}
      <StallNotice
        status={shownStatusOf(item.status, currentRunOf(item.status, runs))}
        text={stallText}
        advice={failureAdviceOf({ ...item, run: facts.run })}
        label={stallLabel}
        items={configIssueItems}
        omittedText={omittedIssuesText}
        target={target}
        rereviewItemId={item.rereviewRequestable ? item.id : null}
      />
      {/* 入力待ちのカード。止まったタスクの、エージェントの最後の文と、確かめたことを見せ、補足を受けて「続ける」。 */}
      <InputRequestCard
        itemId={item.id}
        status={item.status}
        stop={item.inputRequest}
        fromIssue={item.issue !== null}
        bandSaysFixLimit={fixLimitInBand}
      />
      {/* 足した後に、元の Issue の本文が編集されたか、コメントが付いたときの知らせ。変わった中身は出さず、GitHub へのリンクと「確認済みにする」を置く。 */}
      {item.issue !== null && (
        <>
          <IssueChangeSection item={item} issue={item.issue} />
          {/* PR をマージした後も、元の Issue が残っているときの知らせ。入れなかった部分を見せ、「閉じる」と「残す」を置く。 */}
          <IssueLeftoverSection item={item} issueUrl={item.issue.url} />
        </>
      )}
      {/* GitHub のコメントの受け取りの知らせ。止めた訳と戻し方、または回数の上限で待つ訳と再開の時刻を出す。 */}
      <IntakeNotice
        notice={commentIntakeNotice(
          item.commentIntake,
          item.commentIntakeResumesAt,
          new Date(now),
        )}
      />
      {/* PR が既定のブランチと衝突しているときの知らせ。マージできないことと、頼み方を出し、頼めるタスクには「衝突の解消を依頼」を置く。帯には出さない。 */}
      <ConflictNotice
        itemId={item.id}
        notice={pullRequestConflictNotice(
          { ...item, run: facts.run },
          `「${PULL_REQUEST_CONFLICT_ASK_LABEL}」を押す`,
        )}
      />
      {/* PR の CI が落ちたときの知らせ。原因か、調べ始めない理由と、次にすることを出し、前の先頭の失敗を並べる。帯には出さない。 */}
      <CiRepairNotice notice={ciRepairNotice(item)} />
      {/* CI のファイルの変更で止めた実行の、触れたファイルと「承認して進める」。承認した後の読み直しで、高さごと消える。 */}
      {/* 止めたコミットが替わったときと、読めなかった表示との間では、節を残し、中身をその場で置き換える(key を替えない)。 */}
      <AnimatePresence initial={false}>
        {ciFiles !== null && (
          <HeightReveal key="ci-files">
            <CiFilesSection itemId={item.id} data={ciFiles} />
          </HeightReveal>
        )}
      </AnimatePresence>
      <DocumentGate
        item={item}
        runs={runs}
        gate={gate}
        requirements={requirements}
        onRedo={onRedo}
        onRedoMockup={onRedoMockup}
        onRedoFromRequirements={onRedoFromRequirements}
      />
      {/* 分けたサブタスクの今。分けた親は、自分の実行がもう進まないので、終わった回より先に見せる。 */}
      <ChildrenSection items={item.children} progress={item.childrenProgress} />
      <RunAttempts
        itemId={item.id}
        runs={runs}
        queued={item.changeRequest}
        toggled={toggled}
        onToggle={onToggle}
        fixLimit={fixLimit}
        itemStatus={item.status}
        stopReasonInBand={stopReasonInBand}
        rereviewPending={item.rereviewPending}
        continuationHold={continuationHoldOf(item)}
        itemKind={item.kind}
        currentPrUrl={pullRequest?.url ?? null}
        originNumber={item.originItem?.number ?? null}
        shownStopId={
          shownInputRequest(item.status, item.inputRequest)?.id ?? null
        }
        shownDocuments={[
          ...(gate === undefined
            ? []
            : [{ runId: gate.run.id, document: gate.document }]),
          ...(requirements === undefined
            ? []
            : [
                {
                  runId: requirements.runId,
                  document: "requirements" as const,
                },
              ]),
        ]}
        now={now}
      />
    </>
  );
}
