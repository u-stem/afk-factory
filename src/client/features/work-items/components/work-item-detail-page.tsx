import { SearchIcon, Trash2Icon } from "lucide-react";
import { useMemo, useRef, useState } from "react";

import { Page } from "@/client/components/page";
import type { PageCommandGroup } from "@/client/components/page-commands";
import type {
  RepositorySetup,
  Run,
  WorkItemDetail,
  WorkLog,
} from "@/client/features/work-items/api/work-items-api";
import {
  ACTION_ICONS,
  focusCurrentAction,
  OPENS_DIALOG,
} from "@/client/features/work-items/components/detail-actions";
import { DetailBarTitle } from "@/client/features/work-items/components/detail-bar-title";
import { ChildrenSection } from "@/client/features/work-items/components/detail-children-section";
import { DefectSections } from "@/client/features/work-items/components/detail-defect-sections";
import { DetailDialogs } from "@/client/features/work-items/components/detail-dialogs";
import { DetailProperties } from "@/client/features/work-items/components/detail-properties";
import { DetailResult } from "@/client/features/work-items/components/detail-result";
import { DetailRunsTab } from "@/client/features/work-items/components/detail-runs-tab";
import { DetailTabs } from "@/client/features/work-items/components/detail-tabs";
import { DetailTitleNote } from "@/client/features/work-items/components/detail-title-note";
import { DetailToolbar } from "@/client/features/work-items/components/detail-toolbar";
import { MarkdownBody } from "@/client/features/work-items/components/markdown-body";
import { ReportOutline } from "@/client/features/work-items/components/report-outline";
import { WorkItemImages } from "@/client/features/work-items/components/work-item-images";
import { WorkLogView } from "@/client/features/work-items/components/work-log";
import { useAuditCommand } from "@/client/features/work-items/hooks/use-audit-command";
import { useDeleteWorkItem } from "@/client/features/work-items/hooks/use-delete-work-item";
import {
  useDetailActions,
  useDetailDialogs,
} from "@/client/features/work-items/hooks/use-detail-actions";
import { useDetailToggles } from "@/client/features/work-items/hooks/use-detail-toggles";
import { useDropStaleChangeRequestDraft } from "@/client/features/work-items/hooks/use-drop-stale-change-request-draft";
import { useDropStaleInputNoteDraft } from "@/client/features/work-items/hooks/use-drop-stale-input-note-draft";
import { auditDefectSourceOf } from "@/client/features/work-items/lib/audit-finding-defect";
import type { CiFilesData } from "@/client/features/work-items/lib/ci-files-loader";
import { bandFactsOf } from "@/client/features/work-items/lib/detail-band";
import { detailTabItemOf } from "@/client/features/work-items/lib/detail-tab-item";
import { requirementsRedoTargetOf } from "@/client/features/work-items/lib/gate-review";
import { shownInputRequest } from "@/client/features/work-items/lib/input-request";
import {
  type DetailTab,
  isReportEntry,
  resultViewOf,
} from "@/client/features/work-items/lib/investigation-result";
import {
  ITEM_ACTION_KEYWORDS,
  ITEM_ACTION_LABELS,
} from "@/client/features/work-items/lib/item-actions";
import {
  NO_OUTLINE,
  outlineEntriesFor,
} from "@/client/features/work-items/lib/report-outline";
import { hasClockText } from "@/client/features/work-items/lib/run-labels";
import { currentPullRequestOf } from "@/client/features/work-items/lib/run-summary";
import type { ProductOption } from "@/client/features/work-items/lib/work-item-product";
import { useBackTarget } from "@/client/hooks/use-back-target";
import { useMinuteClock } from "@/client/hooks/use-minute-clock";
import type { ScreenLink } from "@/client/lib/back-target";
import { listPathOfItem, tabOfItem } from "@/client/lib/list-tabs";
import { currentRunOf } from "@/shared/current-run";
import { gateOf, unapprovedRequirementsOf } from "@/shared/gate-review";
import { progressNoteOf } from "@/shared/run-labels";

// 説明のタブの本文。タブの名前が「説明」なので、見出しは付けない。
function Description({ source }: { source: string }) {
  return source === "" ? (
    <p className="text-[15px] text-muted-foreground">説明はありません。</p>
  ) : (
    <MarkdownBody source={source} />
  );
}

/** 作業ログのタブが読んだもの。`runId` は見せる実行の ID で、実行がなければ null(そのときは `log` も null)。 */
export type WorkLogData = {
  readonly runId: string | null;
  readonly log: WorkLog | null;
};

/**
 * 作業項目の詳細の画面(`/items/$id`、`/items/$id/result`、`/items/$id/runs`、`/items/$id/log`)。
 *
 * 説明は Markdown として出す。生の HTML は解釈せず、リンクと画像を絞る(`MarkdownBody`)。
 * 上の帯の右端の「編集」から、追加と同じ形のダイアログで直す。
 * 「…」のメニューと ⌘K から、確認なしで消す。戻すのは、トーストの「元に戻す」である。
 * 今の実行に PR があれば、属性の欄の「PR」に出す。
 * 段階、時間、金額、危険度は、状況のタブの回に出す。
 * 状態と番号は、見出しのすぐ上に出す(`DetailTitleNote`)。進行中は、一覧の行と同じ段階と経った時間を添える。
 * 項目が進まない理由(失敗、一時停止、着手できない、ファクトリーが決めた中止)は、状況のタブの本文の先頭の知らせの帯(`StallNotice`)に出す。
 * 見出しの下のタブで、説明(`/items/$id`)、状況(`/items/$id/runs`)、作業ログ(`/items/$id/log`)を切り替える。調査の項目は、説明と状況の間に結果(`/items/$id/result`)を持つ。レビューの項目は、説明の代わりに結果を持つ。
 * 作業ログのタブは、実行1つ分のエージェントの出力を、古い順に並べる(`WorkLogView`)。見せる実行は、URL の問い合わせ `run` で決まり、省くと、いちばん新しい実行である。
 * 結果のタブは、確認待ちと完了のときだけ、いちばん新しい実行の報告を出す(`resultViewOf`)。状況のタブの回は、その報告へ移る一行だけを出す。
 *
 * @param tab 描くタブ。
 * @param runs 作業項目の実行。新しい順。
 * @param fixLimit 直しの上限。ファクトリーの状態が読めていなければ undefined で、直しの分母を省く。
 * @param ciFiles 状況のタブの「ワークフローの変更」の節に出すもの。出さないときは null。
 * @param workLog 作業ログのタブに出すもの。`runId` は見せる実行の ID で、実行がなければ null。作業ログのタブを描かないときは null。
 * @param focusLastStatement 作業ログのタブへ、最後の文を求めて着いたか(URL の問い合わせ `at`)。
 * @param onSelectLogRun 作業ログのタブで回を選んだときに、実行の ID を渡す。
 */
export function WorkItemDetailPage({
  tab,
  item,
  runs,
  products,
  setups,
  fixLimit,
  ciFiles,
  workLog,
  focusLastStatement,
  onSelectLogRun,
}: {
  tab: DetailTab;
  item: WorkItemDetail;
  runs: readonly Run[];
  products: readonly ProductOption[];
  setups: readonly RepositorySetup[] | null;
  fixLimit: number | undefined;
  ciFiles: CiFilesData | null;
  workLog: WorkLogData | null;
  focusLastStatement: boolean;
  onSelectLogRun: (runId: string) => void;
}) {
  // ルーターは、同じルートで `params` だけが変わっても、部品を作り直さない。
  // 作り直さないと、項目 A の入力のまま項目 B へ移り、保存で B を A の内容で上書きしうる。
  return (
    <WorkItemDetailView
      key={item.id}
      tab={tab}
      item={item}
      runs={runs}
      products={products}
      setups={setups}
      fixLimit={fixLimit}
      ciFiles={ciFiles}
      workLog={workLog}
      focusLastStatement={focusLastStatement}
      onSelectLogRun={onSelectLogRun}
    />
  );
}

function WorkItemDetailView({
  tab,
  item,
  runs,
  products,
  setups,
  fixLimit,
  ciFiles,
  workLog,
  focusLastStatement,
  onSelectLogRun,
}: {
  tab: DetailTab;
  item: WorkItemDetail;
  runs: readonly Run[];
  products: readonly ProductOption[];
  setups: readonly RepositorySetup[] | null;
  fixLimit: number | undefined;
  ciFiles: CiFilesData | null;
  workLog: WorkLogData | null;
  focusLastStatement: boolean;
  onSelectLogRun: (runId: string) => void;
}) {
  const run = currentRunOf(item.status, runs);
  // 要件か設計の確認を待っている実行。あれば、「要件の確認」「設計の確認」の節を出し、その回の文書の閉じた行は出さない。
  const gate = gateOf(runs);
  // 設計の確認から、要件をやり直せるとき。「要件からやり直す」を出す。
  const requirementsRedoTarget = requirementsRedoTargetOf(
    gate,
    unapprovedRequirementsOf(runs, gate),
  );
  // 時計は、時刻とともに変わる文(進んでいる実行の時間、一時停止の解除の時刻)を出すときだけ動かす。
  // 受け取りを再開する時刻は、今日かどうかを書き分けるので、出すときは動かす。
  const now = useMinuteClock(
    runs.some(hasClockText) || item.commentIntakeResumesAt !== null,
  );
  // 知らせの帯の文と、見出しの上の進み具合は、一覧の行と同じ関数で決める。着手待ちは、今の実行を持たない(currentRunOf)。
  const facts = bandFactsOf(item, run, fixLimit);
  const pullRequest = currentPullRequestOf(run);
  const progress = progressNoteOf(facts, fixLimit);
  const dialogs = useDetailDialogs();
  // 状態の操作の組。修正依頼のダイアログが、依頼に成功して閉じたときに、入れ替わった操作へフォーカスを移す。
  const actionsGroup = useRef<HTMLDivElement>(null);
  // 完了と中止の項目には、もう依頼を出せない。残った依頼の下書きは捨てる。
  useDropStaleChangeRequestDraft(item.id, item.status);
  // 入力待ちでなくなった項目と、別の止まりに書いた補足の下書きは捨てる。
  useDropStaleInputNoteDraft(
    item.id,
    item.status === "awaiting_input" ? (item.inputRequest?.id ?? null) : null,
  );
  const {
    toggledAttempts,
    toggleAttempt,
    logStates,
    toggleLogEntry,
    recordLogSections,
  } = useDetailToggles();
  // 調査結果のタブの目次。報告の章と節を並べる。項目が3つに満たないときと、報告がないときは、出さない(`reportOutlineOf`)。
  // 報告を描けず、代わりの文を出したときも、出さない。代わりの文には、移る先の見出しがないため。
  // 現在地の印の状態は、目次の部品(`ReportOutline`)が持つ。ここで持つと、スクロールのたびに、画面全体と報告を描き直すため。
  const resultView = resultViewOf(item, runs);
  const [failedRunId, setFailedRunId] = useState<string | null>(null);
  const outlineEntries =
    tab === "result" ? outlineEntriesFor(resultView, failedRunId) : NO_OUTLINE;
  // 直前の画面がわからないとき(直接開いたときなど)に、「戻る」で移る上の階層。項目が一覧で並ぶタブにする。
  const tabItem = detailTabItemOf(item);
  // 読み直しのたびに、材料は別のオブジェクトになるので、タブは先に決めて、値で比べる。
  const listTab = tabOfItem(tabItem);
  const parentHref = listPathOfItem(tabItem);
  const parent = useMemo<ScreenLink>(
    () => ({ title: "作業項目", href: parentHref }),
    [parentHref],
  );
  // 消した後は、「戻る」と同じ一覧へ移る。
  const back = useBackTarget(parent);
  const deleteItem = useDeleteWorkItem({
    id: item.id,
    title: item.title,
    productId: item.productId,
    tab: listTab,
    backHref: back.href,
  });
  const { controls, starts, actions, bar, overflow, compact, confirmWithdraw } =
    useDetailActions(item, run, dialogs);
  // 監査の操作。「…」のメニューと ⌘K が共有する。
  const audit = useAuditCommand(item);
  const commands = useMemo<PageCommandGroup>(
    () => ({
      heading: "この項目",
      commands: [
        // 上の帯のボタンと同じ操作を、同じ順に置き、「…」のメニューの操作を続ける。
        ...actions.map((action) => ({
          id: action,
          label: ITEM_ACTION_LABELS[action],
          icon: ACTION_ICONS[action],
          keywords: ITEM_ACTION_KEYWORDS[action],
          // ダイアログを開くコマンドは、ダイアログが最初の欄へフォーカスを移す。
          movesFocus: OPENS_DIALOG.has(action),
          onSelect: starts[action],
        })),
        // 「…」のメニューと同じく、削除の前に置く。
        ...(audit === undefined
          ? []
          : [
              {
                id: "audit",
                label: audit.paletteLabel,
                icon: SearchIcon,
                keywords: ["監査", "audit"],
                onSelect: audit.start,
              },
            ]),
        {
          id: "delete",
          label: "この項目を削除",
          icon: Trash2Icon,
          keywords: ["削除", "delete"],
          onSelect: deleteItem,
        },
      ],
    }),
    [actions, starts, audit, deleteItem],
  );
  const focusActions = () => focusCurrentAction(actionsGroup.current);

  return (
    <>
      <Page
        back={parent}
        // 状態の操作、「…」と、スクロールの後の状態のラベルを、320px の幅でも1行に収めるため、狭い幅では「戻る」を矢印だけにする。
        compactBack
        title={item.title}
        titleNote={
          <DetailTitleNote item={item} progress={progress} now={now} />
        }
        barTitle={<DetailBarTitle item={item} />}
        aside={
          // 広い幅では、右の欄は画面に貼り付く。属性の下に目次を置き、欄の高さが画面を超えたときは、目次だけを欄の中で流す。
          <div className="flex flex-col @3xl:max-h-[calc(100svh-5.75rem)]">
            <div className="shrink-0">
              <DetailProperties
                item={item}
                products={products}
                pullRequest={pullRequest}
                now={now}
              />
            </div>
            {/* 広い幅だけ、ここに出す。狭い幅の目次は、タブの下にある。属性の下に置くと、タブより先に長い並びが来るため。 */}
            {outlineEntries.length > 0 && (
              <ReportOutline
                variant="side"
                entries={outlineEntries}
                className="mt-7 -mr-1 -mb-1 -ml-3 hidden min-h-0 overflow-y-auto py-1 pr-1 pl-3 @3xl:block"
              />
            )}
          </div>
        }
        commands={commands}
        tabs={<DetailTabs tab={tab} kind={item.kind} itemId={item.id} />}
        toolbar={
          <DetailToolbar
            bar={bar}
            overflow={overflow}
            compact={compact}
            controls={controls}
            starts={starts}
            groupRef={actionsGroup}
            editable={!isReportEntry(item)}
            onEdit={() => dialogs.edit.setOpen(true)}
            audit={audit}
            onDelete={deleteItem}
          />
        }
      >
        {/* 見出しのまとまりから本文までの間は、ほかの画面の最初の節までの間とそろえる(docs/ui/principles.md の「見出し」)。 */}
        <div className="mt-9">
          {tab === "description" ? (
            <>
              <Description source={item.description} />
              <WorkItemImages
                itemId={item.id}
                images={item.images}
                failures={item.imageFailures}
              />
              <ChildrenSection
                items={item.children}
                progress={item.childrenProgress}
              />
              <DefectSections cause={item.cause} defects={item.defects} />
            </>
          ) : tab === "result" ? (
            <>
              {/* 広い幅では、目次は右の欄にある。狭い幅だけ、タブの直下に、閉じた目次を置く。 */}
              {outlineEntries.length > 0 && (
                <div className="mb-6 @3xl:hidden">
                  <ReportOutline variant="inline" entries={outlineEntries} />
                </div>
              )}
              <DetailResult
                itemId={item.id}
                view={resultView}
                kind={item.kind}
                canRetry={actions.includes("retry")}
                defectSource={auditDefectSourceOf(item)}
                onFail={setFailedRunId}
              />
            </>
          ) : tab === "log" ? (
            <WorkLogView
              itemId={item.id}
              stop={shownInputRequest(item.status, item.inputRequest)}
              runs={runs}
              run={
                runs.find((candidate) => candidate.id === workLog?.runId) ??
                null
              }
              kind={item.kind}
              log={workLog?.log ?? null}
              states={logStates}
              onToggle={toggleLogEntry}
              onRecord={recordLogSections}
              focusLast={focusLastStatement}
              onSelectRun={onSelectLogRun}
              now={now}
            />
          ) : (
            <DetailRunsTab
              item={item}
              runs={runs}
              facts={facts}
              gate={gate}
              pullRequest={pullRequest}
              ciFiles={ciFiles}
              fixLimit={fixLimit}
              now={now}
              toggled={toggledAttempts}
              onToggle={toggleAttempt}
              onRedo={() => dialogs.gateRedo.setOpen(true)}
              onRedoFromRequirements={
                requirementsRedoTarget === undefined
                  ? undefined
                  : () => dialogs.requirementsRedo.setOpen(true)
              }
            />
          )}
        </div>
      </Page>
      <DetailDialogs
        item={item}
        products={products}
        setups={setups}
        runs={runs}
        gate={gate}
        requirementsRedoTarget={requirementsRedoTarget}
        prNumber={pullRequest?.number ?? null}
        dialogs={dialogs}
        onConfirmWithdraw={confirmWithdraw}
        focusActions={focusActions}
      />
    </>
  );
}
