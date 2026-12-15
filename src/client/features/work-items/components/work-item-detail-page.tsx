import { Link, linkOptions } from "@tanstack/react-router";
import {
  CheckIcon,
  CircleSlashIcon,
  HandIcon,
  type LucideIcon,
  MessageSquareTextIcon,
  MessageSquareXIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  RotateCcwIcon,
  Trash2Icon,
  Undo2Icon,
} from "lucide-react";
import { AnimatePresence, m, useIsPresent } from "motion/react";
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { ExternalLink } from "@/client/components/external-link";
import { BelowFieldReveal } from "@/client/components/form-feedback";
import { HeightReveal } from "@/client/components/height-reveal";
import { MoreActionsMenu } from "@/client/components/more-actions-menu";
import { Page } from "@/client/components/page";
import type { PageCommandGroup } from "@/client/components/page-commands";
import { PageTabs } from "@/client/components/page-tabs";
import { PendingLabel } from "@/client/components/pending-label";
import { Phrases } from "@/client/components/phrases";
import { RenderGuard } from "@/client/components/render-guard";
import { RepositoryLink } from "@/client/components/repository-link";
import { Button } from "@/client/components/ui/button";
import type {
  Run,
  WorkItemDetail,
  WorkItemKind,
  WorkLog,
} from "@/client/features/work-items/api/work-items-api";
import { CiFilesSection } from "@/client/features/work-items/components/ci-files-section";
import { ClosePullRequestDialog } from "@/client/features/work-items/components/close-pull-request-dialog";
import { ConflictNotice } from "@/client/features/work-items/components/conflict-notice";
import { EditWorkItemDialog } from "@/client/features/work-items/components/edit-work-item-dialog";
import { GateRedoDialog } from "@/client/features/work-items/components/gate-redo-dialog";
import { GateReviewSection } from "@/client/features/work-items/components/gate-review-section";
import { InputRequestCard } from "@/client/features/work-items/components/input-request-card";
import { IntakeNotice } from "@/client/features/work-items/components/intake-notice";
import { IssueChangeNotice } from "@/client/features/work-items/components/issue-change-notice";
import {
  KindLabel,
  StatusLabel,
} from "@/client/features/work-items/components/kind-status-label";
import { MarkdownBody } from "@/client/features/work-items/components/markdown-body";
import { NoticeActionButton } from "@/client/features/work-items/components/notice-action-button";
import { ProgressNote } from "@/client/features/work-items/components/progress-note";
import { ReportOutline } from "@/client/features/work-items/components/report-outline";
import { ReportView } from "@/client/features/work-items/components/report-view";
import { RequestChangesDialog } from "@/client/features/work-items/components/request-changes-dialog";
import { ReviewResult } from "@/client/features/work-items/components/review-result";
import { RunAttempts } from "@/client/features/work-items/components/run-attempts";
import { StallNotice } from "@/client/features/work-items/components/stall-notice";
import { WithdrawChangeRequestDialog } from "@/client/features/work-items/components/withdraw-change-request-dialog";
import { WorkLogView } from "@/client/features/work-items/components/work-log";
import { useDeleteWorkItem } from "@/client/features/work-items/hooks/use-delete-work-item";
import { useDropStaleChangeRequestDraft } from "@/client/features/work-items/hooks/use-drop-stale-change-request-draft";
import { useDropStaleInputNoteDraft } from "@/client/features/work-items/hooks/use-drop-stale-input-note-draft";
import {
  type ActionControl,
  useAcknowledgeIssueChangesAction,
  useAcknowledgePostMergeProblemAction,
  useConfirmAction,
  useItemAction,
} from "@/client/features/work-items/hooks/use-item-action";
import type { CiFilesData } from "@/client/features/work-items/lib/ci-files-loader";
import {
  gateOf,
  redoTargetOf,
  requirementsRedoTargetOf,
} from "@/client/features/work-items/lib/gate-review";
import { shownInputRequest } from "@/client/features/work-items/lib/input-request";
import {
  type DetailTab,
  detailTabsOf,
  isReportEntry,
  type ReportData,
  reportPlainText,
  type ResultView,
  resultViewOf,
} from "@/client/features/work-items/lib/investigation-result";
import { issueChangeTakeInOf } from "@/client/features/work-items/lib/issue-change";
import {
  acceptsActionClick,
  type ActionLayout,
  actionLayoutOf,
  hidesResume,
  ITEM_ACTION_KEYWORDS,
  ITEM_ACTION_LABELS,
  type ItemAction,
  itemActionsOf,
  requestAvailabilityOf,
  splitActionsForBar,
} from "@/client/features/work-items/lib/item-actions";
import { nextPullRequestCheckText } from "@/client/features/work-items/lib/next-check";
import {
  NO_OUTLINE,
  outlineEntriesFor,
} from "@/client/features/work-items/lib/report-outline";
import { reviewLinkTab } from "@/client/features/work-items/lib/review-link-tab";
import { reviewPlainText } from "@/client/features/work-items/lib/review-plain-text";
import { hasClockText } from "@/client/features/work-items/lib/run-labels";
import {
  type CurrentPullRequest,
  currentPullRequestOf,
  currentRiskOf,
  currentRunOf,
} from "@/client/features/work-items/lib/run-summary";
import { settingsTarget } from "@/client/features/work-items/lib/settings-link";
import { showsUpdatedAt } from "@/client/features/work-items/lib/updated-at";
import { formatWorkItemNumber } from "@/client/features/work-items/lib/work-item-number";
import {
  productAttribute,
  type ProductOption,
} from "@/client/features/work-items/lib/work-item-product";
import {
  locksPlacement,
  showsRepositoryField,
} from "@/client/features/work-items/lib/work-item-repository";
import { withRecordedStates } from "@/client/features/work-items/lib/work-log";
import { useBackTarget } from "@/client/hooks/use-back-target";
import { useMinuteClock } from "@/client/hooks/use-minute-clock";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { useScreenDialog } from "@/client/hooks/use-shared-dialog";
import type { ScreenLink } from "@/client/lib/back-target";
import {
  configIssueText,
  omittedConfigIssuesText,
} from "@/client/lib/config-issue-text";
import { extensionIssueText } from "@/client/lib/extension-issue-text";
import { firstHoldingCandidate } from "@/client/lib/focus-holder";
import { listPathOfItem, tabOfItem } from "@/client/lib/list-tabs";
import { focusMainHeading, isFocusLost } from "@/client/lib/main-content";
import {
  HEIGHT_REVEAL,
  MOTION_BUTTON_TRANSITION,
  SELECTION_FADE,
  tapMotion,
} from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";
import type { ReviewReport } from "@/shared/api-types";
import { formatDateTime } from "@/shared/date-format";
import { defaultPatternOf } from "@/shared/flow-pattern";
import { POST_MERGE_ACK_LABEL, postMergeValue } from "@/shared/post-merge-text";
import {
  PULL_REQUEST_CONFLICT_ASK_LABEL,
  pullRequestConflictNotice,
} from "@/shared/pull-request-conflict-text";
import {
  changeRequestWaitOf,
  commentIntakeNotice,
  hasGithubEntry,
} from "@/shared/request-entry-text";
import { reviewStateText } from "@/shared/review-link-text";
import {
  REVIEW_EMPTY_TEXT,
  REVIEW_RESULT_LABEL,
  REVIEW_UNREADABLE_TEXT,
} from "@/shared/review-report-text";
import {
  RISK_LABEL,
  RISK_TIER_LABELS,
  riskReasonsText,
} from "@/shared/risk-tier-text";
import {
  doneReasonText,
  isRevisionRun,
  progressNoteOf,
  REPORT_UNREADABLE_TEXT,
  rereviewPendingText,
  type RunProgressNote,
  stallBandTextOf,
} from "@/shared/run-labels";
import { issueReferenceParts, sourceLabel } from "@/shared/source-label";
import {
  ATTRIBUTE_LABELS,
  preImplementationText,
  STATUS_LABELS,
  UNDECIDED_TEXT,
} from "@/shared/work-item-labels";

// 項目の今の PR の危険度。段階と、理由の鍵と文。
type CurrentRisk = NonNullable<Run["risk"]>;

// 属性の1行(`dt` と `dd` の組)を囲む `div` の形。列は `dl` の列をそのまま使う(subgrid)。ラベルの列の幅が、どの行でもそろうため。
const PROPERTY_ROW = "col-span-2 grid grid-cols-subgrid items-start";

// 属性の1行の、ラベルと値。
// ラベルと値は、どちらも同じ最小の高さで中央に置く。値が折り返したとき、ラベルは 1 行目にそろう。
// ラベルは、広い幅で折り返すことがある(下の `Properties`)。1行目の中央を値の中央(上の余白の4px + 最小の高さの残り28pxの半分)にそろえるため、
// 行の高さを 18px に決め、上に 5px の余白を取る。1行でも2行でも、1行目の位置が変わらない。
// `stacked` の値は、行を上から積む。1行目は、子が自分で最小の高さを持ち、ラベルと中央をそろえる。
// 行どうしの間隔は、`dl` の gap ではなく、ラベルと値の上の余白(pt-1)で取る。
// 高さごと出し入れする行(`RevealedProperty`)で、間隔も高さと一緒に動かすため。gap は、高さが 0 になっても残り、消えた瞬間に下の属性が跳ぶ。
function PropertyTerms({
  label,
  stacked,
  children,
}: {
  label: string;
  stacked: boolean;
  children: ReactNode;
}) {
  return (
    <>
      <dt className="min-h-8 pt-1 text-muted-foreground">
        <span className="mt-1.25 block leading-4.5 whitespace-nowrap @3xl:whitespace-normal">
          <Phrases text={label} />
        </span>
      </dt>
      <dd
        className={
          stacked
            ? "flex min-h-8 min-w-0 flex-col pt-1"
            : "flex min-h-8 items-center pt-1"
        }
      >
        {children}
      </dd>
    </>
  );
}

function Property({
  label,
  stacked = false,
  children,
}: {
  label: string;
  stacked?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={PROPERTY_ROW}>
      <PropertyTerms label={label} stacked={stacked}>
        {children}
      </PropertyTerms>
    </div>
  );
}

// 高さごと出し入れする属性の1行。`AnimatePresence initial={false}` の中に置く。
// 読み直しで PR ができたときや、やり直したときに、下の属性を飛ばさずに動かすため。
// 開いたときと読み直したときは、元からある行を動かさない。
// はみ出しは切るが、切る縁を外へ広げ、リンクのフォーカスの輪を切らない。
function RevealedProperty({
  label,
  stacked = false,
  children,
}: {
  label: string;
  stacked?: boolean;
  children: ReactNode;
}) {
  return (
    <m.div
      className={cn(PROPERTY_ROW, "overflow-clip [overflow-clip-margin:4px]")}
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: "auto", opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={HEIGHT_REVEAL}
    >
      <PropertyTerms label={label} stacked={stacked}>
        {children}
      </PropertyTerms>
    </m.div>
  );
}

// 属するプロダクト。生きているプロダクトがなければ、行ごと出さない(productAttribute)。
// 名前は、そのプロダクトのページへのリンクにする。頭文字の印は置かない。すぐ隣の名前の最初の1字と同じことを言うため。
function ProductProperty({
  productId,
  products,
}: {
  productId: string | null;
  products: readonly ProductOption[];
}) {
  const attribute = productAttribute(productId, products);
  if (attribute.kind === "hidden") return null;
  return (
    <Property label={ATTRIBUTE_LABELS.product}>
      {attribute.kind === "unassigned" ? (
        <span className="text-muted-foreground">{UNDECIDED_TEXT}</span>
      ) : (
        <Link
          to="/products/$id"
          params={{ id: attribute.product.id }}
          className="min-w-0 rounded-sm font-medium text-pretty underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <Phrases text={attribute.product.name} />
        </Link>
      )}
    </Property>
  );
}

// 操作のボタンのアイコン。⌘K のコマンドにも同じアイコンを出す。
const ACTION_ICONS = {
  hold: HandIcon,
  release: Undo2Icon,
  pause: PauseIcon,
  resume: PlayIcon,
  cancel: CircleSlashIcon,
  retry: RotateCcwIcon,
  requestChanges: MessageSquareTextIcon,
  closeAndRetry: RotateCcwIcon,
  closeAndCancel: CircleSlashIcon,
  withdraw: MessageSquareXIcon,
  confirm: CheckIcon,
} as const satisfies Record<ItemAction, LucideIcon>;

// 押すと、確認か入力のダイアログを開く操作。⌘K では、ダイアログが最初の欄へフォーカスを移す。「…」のメニューからは、メニューが閉じ終えてから開く。
const OPENS_DIALOG: ReadonlySet<ItemAction> = new Set([
  "requestChanges",
  "closeAndRetry",
  "closeAndCancel",
]);

// ボタンの形。理由は docs/ui/detail.md の「状態の操作」にある。
const ACTION_VARIANTS = {
  hold: "outline",
  release: "outline",
  pause: "outline",
  resume: "outline",
  cancel: "ghost",
  retry: "outline",
  requestChanges: "outline",
  closeAndRetry: "outline",
  closeAndCancel: "ghost",
  withdraw: "ghost",
  confirm: "outline",
} as const satisfies Record<ItemAction, "outline" | "ghost">;

// 上の帯の「編集」の左に置く、状態を変える操作のボタン。
// 消えていく間(状態が替わった後)は押しても何もしない。二度目の要求が 409 になり、「今はできない」と知らせてしまうため。
// `disabled` にはしない。押せない見た目に替わるのと、フォーカスが消えていく途中で外れるのを避けるため。
// どのボタンも、ダブルクリックの2回目を受け付けない(acceptsActionClick)。
// 入れ替わって現れたボタンは、現れてすぐのポインターの押下も受け付けない(ACTION_ARRIVAL_GUARD_MS)。
function ActionButton({
  action,
  control,
  opened,
  groupPresent,
}: {
  action: ItemAction;
  control: ActionControl;
  /** 組を置いた画面が、最初の描画を終えたか。終えた後に現れたボタンだけを、現れた時刻から守る。 */
  opened: RefObject<boolean>;
  /** 外側の組が残っているか。左の操作は内側の出し入れの中にあり、外側の組が消えていくことを自分では知れないため。 */
  groupPresent: boolean;
}) {
  const reduceMotion = usePrefersReducedMotion();
  const isPresent = useIsPresent() && groupPresent;
  const Icon = ACTION_ICONS[action];
  // 画面を開いたときからあるボタンは -Infinity のままにし、すぐ押せるようにする。
  // 描く前に記録するので、現れた最初のフレームから守る。
  const arrivedAt = useRef(Number.NEGATIVE_INFINITY);
  useLayoutEffect(() => {
    if (opened.current) arrivedAt.current = performance.now();
  }, [opened]);
  return (
    <Button
      asChild
      variant={ACTION_VARIANTS[action]}
      size="sm"
      className={cn(
        "relative text-[13px]",
        MOTION_BUTTON_TRANSITION,
        !isPresent && "pointer-events-none",
      )}
    >
      <m.button
        type="button"
        onClick={(event) => {
          if (!isPresent) return;
          const sinceArrivalMs = performance.now() - arrivedAt.current;
          if (!acceptsActionClick(event.detail, sinceArrivalMs)) return;
          void control.start();
        }}
        aria-disabled={!isPresent || undefined}
        // 消えていく間のボタンは、フォーカスを持てないものとして扱う(`cannotHoldFocus`)。
        data-leaving={!isPresent || undefined}
        aria-busy={control.saving || undefined}
        {...tapMotion(reduceMotion)}
      >
        <PendingLabel pending={control.pending} pendingText="処理中">
          {/* 375px 未満では、アイコンを隠して文字を残す。「修正依頼・質問」の長い名前を、320px の帯に、「編集」と「…」と並べて収めるため。 */}
          <Icon className="hidden size-3.5 text-muted-foreground min-[375px]:block" />
          {ITEM_ACTION_LABELS[action]}
        </PendingLabel>
      </m.button>
    </Button>
  );
}

// 今ある組の最初のボタンへフォーカスを移す。消えていく間のボタンは飛ばす。組がなければ、本文の見出しへ移す。
function focusCurrentAction(group: HTMLElement | null) {
  const next =
    group === null
      ? undefined
      : firstHoldingCandidate(
          Array.from(group.querySelectorAll<HTMLElement>("button")),
          document.body,
        );
  if (next === undefined) {
    focusMainHeading();
    return;
  }
  next.focus({ preventScroll: true });
}

// 押したボタンが消えて、フォーカスが行き場を失ったら、今ある組の最初のボタンへ移す。組がなければ、本文の見出しへ移す。
// 一時停止と再開のように続けて押す操作で、キーボードの位置を残すため。
// 読み直した画面が描かれてから調べるので、次のフレームで動く。
function focusActionsIfLost(group: HTMLElement | null) {
  requestAnimationFrame(() => {
    if (isFocusLost(document.activeElement)) focusCurrentAction(group);
  });
}

// 不透明度で出し入れする操作の組。前の組と新しい組は、同じ格子の升に右へ寄せて重ねる。
function FadingGroup({ children }: { children: ReactNode }) {
  return (
    <m.div
      className="col-start-1 row-start-1 flex items-center gap-1"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={SELECTION_FADE}
    >
      {children}
    </m.div>
  );
}

// 状態でできる操作の組。「中止」を含む組どうしでは作り直さず、「中止」を同じ場所に、不透明なまま残す(actionLayoutOf)。
// その間は、「中止」の左の操作だけを入れ替える(例: 「一時停止」と「再開」)。
function ActionGroup({
  layout,
  controls,
  opened,
  onLeadExitComplete,
}: {
  layout: ActionLayout;
  controls: Readonly<Record<ItemAction, ActionControl>>;
  opened: RefObject<boolean>;
  onLeadExitComplete: () => void;
}) {
  const groupPresent = useIsPresent();
  return (
    <FadingGroup>
      <div className="grid justify-items-end">
        <AnimatePresence initial={false} onExitComplete={onLeadExitComplete}>
          {layout.lead.length > 0 && (
            <FadingGroup key={layout.lead.join(" ")}>
              {layout.lead.map((action) => (
                <ActionButton
                  key={action}
                  action={action}
                  control={controls[action]}
                  opened={opened}
                  groupPresent={groupPresent}
                />
              ))}
            </FadingGroup>
          )}
        </AnimatePresence>
      </div>
      {layout.cancel !== null && (
        <ActionButton
          action={layout.cancel}
          control={controls[layout.cancel]}
          opened={opened}
          groupPresent={groupPresent}
        />
      )}
    </FadingGroup>
  );
}

// 状態でできる操作のボタン。状態が変わったら、変わる部分を不透明度で入れ替える(組の大きさが違うため)。
// どの部分も右へ寄せて重ねるので、入れ替わる間も、「編集」と「…」は動かない。
// 開いたときと読み直したときは、元からある組を動かさない。
function ActionButtons({
  actions,
  controls,
  groupRef,
}: {
  actions: readonly ItemAction[];
  controls: Readonly<Record<ItemAction, ActionControl>>;
  /** 組を囲む要素。ダイアログが閉じたときに、今ある操作へフォーカスを移すため、画面が持つ。 */
  groupRef: RefObject<HTMLDivElement | null>;
}) {
  // 子の layout effect は親より先に動くので、最初の描画のボタンは、これが false のうちに記録を終える。
  const opened = useRef(false);
  useLayoutEffect(() => {
    opened.current = true;
  }, []);
  const layout = actionLayoutOf(actions);
  const focusIfLost = () => focusActionsIfLost(groupRef.current);
  return (
    <div ref={groupRef} className="grid justify-items-end">
      <AnimatePresence initial={false} onExitComplete={focusIfLost}>
        {actions.length > 0 && (
          <ActionGroup
            key={layout.key}
            layout={layout}
            controls={controls}
            opened={opened}
            onLeadExitComplete={focusIfLost}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

// 項目の今の PR。PR ができたときと、待機中に戻したときは、行が高さごと出入りする。
// 確認待ちの間は、リンクの下に、次に状態を確かめる時刻を添える。出入りは、「状態」の値の下の文と同じく、高さごと動かす。
// 2行目の下の余白(pb-1)も、高さが動く箱の中に持たせる。
function PullRequestProperty({
  pullRequest,
  nextCheckText,
}: {
  pullRequest: CurrentPullRequest | undefined;
  nextCheckText: string | undefined;
}) {
  return (
    <AnimatePresence initial={false}>
      {pullRequest !== undefined && (
        <RevealedProperty key="pr" label={ATTRIBUTE_LABELS.pullRequest} stacked>
          {/* 2行目が下に入っても、リンクがラベルと中央をそろえたままにするため、この行にも高さを持たせる。 */}
          <span className="flex min-h-7 items-center">
            <ExternalLink href={pullRequest.url}>
              <span className="tabular-nums">#{pullRequest.number}</span>
            </ExternalLink>
          </span>
          <BelowFieldReveal show={nextCheckText !== undefined}>
            <p className="pb-1 text-pretty text-muted-foreground tabular-nums">
              {nextCheckText !== undefined && <Phrases text={nextCheckText} />}
            </p>
          </BelowFieldReveal>
        </RevealedProperty>
      )}
    </AnimatePresence>
  );
}

// 項目の今の PR の「危険度」の行。決めた実行があるときだけ出す。PR の行と同じく、行が高さごと出入りする。
// 値は段階の語だけで、色は付けない。警告に見えるのは、低と中には、そぐわないため。
// 理由は、値の下に、短い名前を「、」でつないだ1行で、控えめな色で並べる。ツールチップに隠さず、読めるようにするため。理由がない(低)ときは、下の文を出さない。
// 決まりは、画面には書かない。決めるのはサーバーで、今は記録するだけである。
function RiskProperty({ risk }: { risk: CurrentRisk | undefined }) {
  return (
    <AnimatePresence initial={false}>
      {risk !== undefined && (
        <RevealedProperty key="risk" label={RISK_LABEL} stacked>
          {/* 理由が下に入っても、段階の語がラベルと中央をそろえたままにするため、この行にも高さを持たせる。 */}
          <span className="flex min-h-7 items-center">
            {RISK_TIER_LABELS[risk.tier]}
          </span>
          <BelowFieldReveal show={risk.reasons.length > 0}>
            <p className="pb-1 text-pretty text-muted-foreground">
              <Phrases text={riskReasonsText(risk)} />
            </p>
          </BelowFieldReveal>
        </RevealedProperty>
      )}
    </AnimatePresence>
  );
}

// 「マージ後」の行の「確認済みにする」。値の下の箱(`BelowFieldReveal`)が出ていく間は、押しても何もしない。
// 出ていく間のボタンは、フォーカスを持てないものとして扱われる(`cannotHoldFocus`)。押した後のフォーカスが、見出しへ移るため。
// 箱が出ていく間の中身は、描き直されないので、出ていくことは、この部品が自分で読む。
function PostMergeAckButton({ control }: { control: ActionControl }) {
  const present = useIsPresent();
  return (
    <NoticeActionButton
      control={control}
      present={present}
      pendingText="確認中"
    >
      {POST_MERGE_ACK_LABEL}
    </NoticeActionButton>
  );
}

// マージした PR の「マージ後」の行。CI の失敗か revert があるときだけ出す。成功、CI がないこと、まだ決まっていないことは、出さない。
// 確認済みにするまでは、値の下に「確認済みにする」を置く。確認済みにした後も、行は残る。何が起きたかを、後から読めるようにするため。
// 確認済みにした後に別の問題が増えると、ボタンが戻る。読み直しで出入りするので、行も、ボタンの箱も、高さごと動かす。
function PostMergeProperty({
  id,
  postMerge,
}: {
  id: string;
  postMerge: WorkItemDetail["postMerge"];
}) {
  const acknowledge = useAcknowledgePostMergeProblemAction(
    id,
    postMerge?.problem ?? null,
  );
  return (
    <AnimatePresence initial={false}>
      {postMerge !== null && (
        <RevealedProperty
          key="post-merge"
          label={ATTRIBUTE_LABELS.postMerge}
          stacked
        >
          {/* 下にボタンが入っても、値がラベルと中央をそろえたままにするため、この行にも高さを持たせる。 */}
          <span className="flex min-h-7 items-center text-pretty">
            <Phrases text={postMergeValue(postMerge.problem)} />
          </span>
          <BelowFieldReveal show={!postMerge.seen}>
            <div className="pt-1 pb-1">
              <PostMergeAckButton control={acknowledge} />
            </div>
          </BelowFieldReveal>
        </RevealedProperty>
      )}
    </AnimatePresence>
  );
}

// 項目の行き先を指すリンクの見た目。属性の行のリンクは、どれも同じ見た目にする。
const ITEM_LINK =
  "min-w-0 rounded-sm font-medium tabular-nums underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50";

// 元の項目の「レビュー」の行。ファクトリーが作った PR を、ファクトリーがレビューしたときだけ出す。
// 番号がレビューの項目へのリンクで、右に、レビューの状態を1つの文字列で添える(`reviewStateText`)。指摘の中身は、エージェントが書いた文なので、出さない。
// 結果を読める状態(確認待ちと完了)では、結果のタブを開く。ほかは、説明のタブを開く。
// 読み直しでレビューができたときに、下の属性を飛ばさないよう、PR の行と同じく高さごと出入りする。
// レビューから戻ったときは、このリンクがフォーカスを受ける(data-arrival-focus、use-focus-on-navigation.ts)。
function ReviewProperty({ review }: { review: WorkItemDetail["review"] }) {
  return (
    <AnimatePresence initial={false}>
      {review !== null && (
        <RevealedProperty key="review" label={ATTRIBUTE_LABELS.review}>
          <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
            <Link
              {...(reviewLinkTab(review.status) === "result"
                ? linkOptions({
                    to: "/items/$id/result",
                    params: { id: review.id },
                  })
                : linkOptions({ to: "/items/$id", params: { id: review.id } }))}
              data-arrival-focus={`/items/${review.id}`}
              className={ITEM_LINK}
            >
              {formatWorkItemNumber(review.number)}
            </Link>
            <span className="min-w-0 text-pretty text-muted-foreground">
              <Phrases text={reviewStateText(review)} />
            </span>
          </span>
        </RevealedProperty>
      )}
    </AnimatePresence>
  );
}

// レビューの項目の「元の項目」の行。レビューする PR を、ファクトリーが作ったときだけ出す。番号が、PR を作った項目へのリンクである。
// 元の項目から戻ったときは、このリンクがフォーカスを受ける(data-arrival-focus、use-focus-on-navigation.ts)。
function OriginItemProperty({
  originItem,
}: {
  originItem: WorkItemDetail["originItem"];
}) {
  return (
    <AnimatePresence initial={false}>
      {originItem !== null && (
        <RevealedProperty key="origin-item" label={ATTRIBUTE_LABELS.originItem}>
          <Link
            to="/items/$id"
            params={{ id: originItem.id }}
            data-arrival-focus={`/items/${originItem.id}`}
            className={ITEM_LINK}
          >
            {formatWorkItemNumber(originItem.number)}
          </Link>
        </RevealedProperty>
      )}
    </AnimatePresence>
  );
}

// 原因の項目と、見つかった不具合の、相手へのリンク。番号とタイトルがリンクで、状態を下の行に淡く添える。
// タイトルは2行までで切る。ツールチップは付けない。全体は、リンク先の項目で読める。
// タイトルは、あえて `Phrases` に通さない。値の列は、番号を除くと全角8文字ほどしかない。
// 文節の切れ目でだけ折ると、1行目が短くなり、2行までに読めるタイトルが減る。
// 行き先は説明のタブである。戻ったときは、このリンクがフォーカスを受ける(data-arrival-focus、use-focus-on-navigation.ts)。
function LinkedItem({ link }: { link: NonNullable<WorkItemDetail["cause"]> }) {
  return (
    <span className="flex min-w-0 flex-col pb-1">
      <Link
        to="/items/$id"
        params={{ id: link.id }}
        data-arrival-focus={`/items/${link.id}`}
        className={cn(ITEM_LINK, "flex items-baseline gap-2 py-1 font-normal")}
      >
        <span className="shrink-0 font-medium">
          {formatWorkItemNumber(link.number)}
        </span>
        <span className="line-clamp-2 min-w-0 break-words">{link.title}</span>
      </Link>
      <span className="text-muted-foreground">
        {STATUS_LABELS[link.status]}
      </span>
    </span>
  );
}

// 不具合の項目の「原因の項目」の行。原因の項目を結んでいるときだけ出す。読み直しで現れるので、レビューの行と同じく高さごと出入りする。
function CauseProperty({ cause }: { cause: WorkItemDetail["cause"] }) {
  return (
    <AnimatePresence initial={false}>
      {cause !== null && (
        <RevealedProperty key="cause" label={ATTRIBUTE_LABELS.cause} stacked>
          <LinkedItem link={cause} />
        </RevealedProperty>
      )}
    </AnimatePresence>
  );
}

// 原因の項目の「見つかった不具合」の行。結んだ不具合の項目が1件でもあるときだけ出す。古い順に、縦に並べる。
function DefectsProperty({ defects }: { defects: WorkItemDetail["defects"] }) {
  return (
    <AnimatePresence initial={false}>
      {defects.length > 0 && (
        <RevealedProperty
          key="defects"
          label={ATTRIBUTE_LABELS.defects}
          stacked
        >
          <ul className="flex min-w-0 flex-col">
            {defects.map((defect) => (
              <li key={defect.id} className="min-w-0">
                <LinkedItem link={defect} />
              </li>
            ))}
          </ul>
        </RevealedProperty>
      )}
    </AnimatePresence>
  );
}

// 「実装の前に」の行。種別の既定と違うパターンを選んだ項目だけに出す。値は、実装の前に書く文書の名前(「要件、設計」)である。既定のままの項目は、出すことがない。
// 編集で選び直すと、読み直しで現れるので、レビューの行と同じく高さごと出入りする。説明の文は足さない。
function PatternProperty({ item }: { item: WorkItemDetail }) {
  const shown =
    item.pattern !== null && item.pattern !== defaultPatternOf(item.kind);
  return (
    <AnimatePresence initial={false}>
      {shown && item.pattern !== null && (
        <RevealedProperty key="pattern" label={ATTRIBUTE_LABELS.pattern}>
          <span className="flex min-w-0 text-pretty">
            <Phrases text={preImplementationText(item.pattern)} />
          </span>
        </RevealedProperty>
      )}
    </AnimatePresence>
  );
}

// 元の Issue と元の PR が持つ、場所の3つの値。どちらも同じ形で、リンクの文字と先を決める。
type OriginReference = {
  readonly repository: string;
  readonly number: number;
  readonly url: string;
};

// 元の Issue か PR へのリンク。所有者を淡く、名前を強く、番号を添えて出す。リポジトリのリンクと同じ見た目と開き方にする。
// 幅が足りないときは、所有者と名前を省き、番号は削らない。番号が、リンクの先を見分ける唯一の手がかりなため。
// 文字の形は、`afkctl show` と同じ `issueReferenceParts` で決める。
function OriginLink({ origin }: { origin: OriginReference }) {
  const { owner, name, number } = issueReferenceParts(origin);
  return (
    <ExternalLink href={origin.url}>
      <span className="flex min-w-0">
        <span className="min-w-0 truncate">
          <span className="text-muted-foreground">{owner}</span>
          <span className="font-medium">{name}</span>
        </span>
        <span className="shrink-0 tabular-nums">{number}</span>
      </span>
    </ExternalLink>
  );
}

// ラベルの列の幅は、広い幅(右の欄)では、全角5文字分(5em)に決める。値の左端と幅が、どの項目でも同じになる。
// 5文字より長いラベル(「見つかった不具合」)は、文節の切れ目(「見つかった」と「不具合」の間)で折り返す。
// 狭い幅(欄が上に積まれる)では、いちばん長いラベルに合わせ、折り返さない。値の左端が、どの行でもそろう。
// 行の高さは、間隔ではなく最小の高さで取る。値が折り返したときだけ、その行が伸びるようにするため。
function Properties({
  item,
  products,
  pullRequest,
  risk,
  nextCheckText,
  progress,
  now,
}: {
  item: WorkItemDetail;
  products: readonly ProductOption[];
  pullRequest: CurrentPullRequest | undefined;
  risk: CurrentRisk | undefined;
  nextCheckText: string | undefined;
  progress: RunProgressNote | undefined;
  now: number;
}) {
  // 登録日時と更新日時の年は、今の時刻で決める。この2つは、時計を動かす理由にしない。年が替わる瞬間に開いたままでも、次に描き直したときに揃う。
  const written = (date: Date) => formatDateTime(date, new Date(now));
  const entry = sourceLabel(item.source);
  const origin = item.issue ?? item.pullRequest;
  return (
    // 行どうしの間隔は、各行の上の余白で取る(PropertyTerms)。最初の行の上の余白は、負の余白で打ち消す。
    <dl className="-mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 text-[13px] @3xl:grid-cols-[5em_minmax(0,1fr)]">
      <Property label="番号">
        <span className="tabular-nums">
          {formatWorkItemNumber(item.number)}
        </span>
      </Property>
      <Property label={ATTRIBUTE_LABELS.kind}>
        <KindLabel kind={item.kind} />
      </Property>
      <PatternProperty item={item} />
      <Property label={ATTRIBUTE_LABELS.status} stacked>
        {/* 2行目(進行中の段階と経った時間)が下に入っても、状態の文字がラベルと中央をそろえたままにするため、この行にも高さを持たせる。 */}
        <span className="flex min-h-7 items-center">
          <StatusLabel status={item.status} />
        </span>
        {/* 進行中は、一覧の行の2行目と同じ文を、状態の下に添える。詳細を開いたら、一覧の行より少ない情報しか見えない、ということがないようにするため。 */}
        {/* 進まない理由は、知らせの帯に出す。読み直しで出入りするので、高さごと動かす。下の余白(pb-1)も、高さが動く箱の中に持たせる。 */}
        <BelowFieldReveal show={progress !== undefined}>
          <p className="pb-1 text-pretty text-muted-foreground tabular-nums">
            {progress !== undefined && (
              <ProgressNote progress={progress} now={now} />
            )}
          </p>
        </BelowFieldReveal>
      </Property>
      <PullRequestProperty
        pullRequest={pullRequest}
        nextCheckText={nextCheckText}
      />
      <RiskProperty risk={risk} />
      <PostMergeProperty id={item.id} postMerge={item.postMerge} />
      <ReviewProperty review={item.review} />
      <ProductProperty productId={item.productId} products={products} />
      {/* リポジトリが1つのプロダクトでは、それに決まるので出さない。選んだリポジトリを外されて決まらない項目では出す。入力の欄と揃える。 */}
      {/* 進行中、一時停止、確認待ちの間と、続きのある中止の間は選び直せないので、そのためには出さない。 */}
      {showsRepositoryField(
        item.productId,
        products,
        item.repository === null &&
          !locksPlacement(item.status, item.canceledMidRun),
      ) && (
        <Property label={ATTRIBUTE_LABELS.repository}>
          {item.repository === null ? (
            <span className="text-muted-foreground">{UNDECIDED_TEXT}</span>
          ) : (
            <RepositoryLink fullName={item.repository} />
          )}
        </Property>
      )}
      {/* 画面以外から作った項目だけに出す。画面から作った項目は、出さないのが普通なので、行を足さない。 */}
      {/* Issue か PR から足した項目は、入口の名前の下に、元の Issue か PR へのリンクを添える。 */}
      {entry !== null && (
        <Property label={ATTRIBUTE_LABELS.source} stacked={origin !== null}>
          {origin === null ? (
            entry
          ) : (
            <>
              {/* 2行目が下に入っても、入口の名前がラベルと中央をそろえたままにするため、この行にも高さを持たせる。 */}
              <span className="flex min-h-7 items-center">{entry}</span>
              <span className="flex min-h-7 items-center pb-1">
                <OriginLink origin={origin} />
              </span>
            </>
          )}
        </Property>
      )}
      <OriginItemProperty originItem={item.originItem} />
      <CauseProperty cause={item.cause} />
      <DefectsProperty defects={item.defects} />
      <Property label={ATTRIBUTE_LABELS.createdAt}>
        <time dateTime={item.createdAt} className="tabular-nums">
          {written(new Date(item.createdAt))}
        </time>
      </Property>
      {showsUpdatedAt(item.createdAt, item.updatedAt, written) && (
        <Property label={ATTRIBUTE_LABELS.updatedAt}>
          <time dateTime={item.updatedAt} className="tabular-nums">
            {written(new Date(item.updatedAt))}
          </time>
        </Property>
      )}
    </dl>
  );
}

// タブの名前。結果のタブは、調査とレビューの項目だけが持つ(`detailTabsOf`)。名前は、種別で変わる。
const TAB_LABELS = {
  description: "説明",
  result: "調査結果",
  runs: "状況",
  log: "作業ログ",
} as const satisfies Record<DetailTab, string>;

function tabLabel(tab: DetailTab, kind: WorkItemKind): string {
  return tab === "result" && kind === "review"
    ? REVIEW_RESULT_LABEL
    : TAB_LABELS[tab];
}

// タブの行き先。`linkOptions` は、行き先の型を保ったまま作るので、タブごとに書く。
function tabLink(tab: DetailTab, id: string) {
  switch (tab) {
    case "description":
      return linkOptions({ to: "/items/$id", params: { id } });
    case "result":
      return linkOptions({ to: "/items/$id/result", params: { id } });
    case "runs":
      return linkOptions({ to: "/items/$id/runs", params: { id } });
    case "log":
      return linkOptions({ to: "/items/$id/log", params: { id } });
  }
}

// 説明のタブの本文。タブの名前が「説明」なので、見出しは付けない。
function Description({ source }: { source: string }) {
  return source === "" ? (
    <p className="text-[15px] text-muted-foreground">説明はありません。</p>
  ) : (
    <MarkdownBody source={source} />
  );
}

// 報告の Markdown を描けなかったときの代わり。報告の文を、そのままの文字で出す。
// 文字の組み立ては、代わりを出すときだけ行う(要素を作るだけでは、組み立てない)。
function PlainReport({ report }: { report: ReportData }) {
  return (
    <p className="text-[15px]/relaxed wrap-anywhere whitespace-pre-wrap">
      {reportPlainText(report)}
    </p>
  );
}

// レビュー報告を描けなかったときの、代わりの文。Markdown として読まない、そのままの文字で出す。
function PlainReview({ report }: { report: ReviewReport }) {
  return (
    <p className="text-[15px]/relaxed wrap-anywhere whitespace-pre-wrap">
      {reviewPlainText(report)}
    </p>
  );
}

// 結果を出せないときの1行。読み戻せなかったときと、まだないときで文が違う。
function emptyResultText(view: "unreadable" | "empty", kind: WorkItemKind) {
  if (kind === "review") {
    return view === "unreadable" ? REVIEW_UNREADABLE_TEXT : REVIEW_EMPTY_TEXT;
  }
  return view === "unreadable"
    ? REPORT_UNREADABLE_TEXT
    : "調査結果はまだありません。";
}

// 結果のタブの本文。タブの名前が「調査結果」か「レビュー結果」なので、見出しは付けない。
// 報告がまだなければ、状況のタブの空の文と同じ形の1行だけを出す。
// 結果を読める状態(確認待ちと完了)のときだけ、報告を出す(`resultViewOf`)。やり直した後は、前の回の報告を出さない。
// `onFail` は、報告を描けず、代わりの文を出したときに、その報告の実行の ID を渡して呼ぶ。目次は、代わりの文には移る先がないので、画面が外す。
function Result({
  itemId,
  view,
  kind,
  canRetry,
  onFail,
}: {
  itemId: string;
  view: ResultView;
  kind: WorkItemKind;
  /** 帯に、「やり直す」の操作があるか。レビューの結果の文が、「やり直す」でやり直せることを添えるかを決める。 */
  canRetry: boolean;
  onFail: (runId: string) => void;
}) {
  if (view.kind === "review") {
    // レビュー報告も、エージェントが書いた Markdown を描く。描画が落ちても、画面全体を落とさない。
    return (
      <RenderGuard
        resetKey={view.runId}
        onFail={onFail}
        fallback={<PlainReview report={view.report} />}
      >
        <ReviewResult
          // 見せる実行が替わったら、開いている指摘を閉じた状態に戻す。
          key={view.runId}
          itemId={itemId}
          runId={view.runId}
          report={view.report}
          reviewPost={view.reviewPost}
          findingFixes={view.findingFixes}
          canRetry={canRetry}
        />
      </RenderGuard>
    );
  }
  if (view.kind === "report") {
    // 報告の Markdown の描画が落ちても、画面全体を落とさない。
    // 上の帯の「完了にする」は、報告が描けなくても押せる。
    return (
      <RenderGuard
        resetKey={view.runId}
        onFail={onFail}
        fallback={<PlainReport report={view.report} />}
      >
        <ReportView report={view.report} />
      </RenderGuard>
    );
  }
  return (
    <p className="text-[15px] text-muted-foreground">
      {emptyResultText(view.kind, kind)}
    </p>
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
 * 今の実行に PR があれば、属性の欄の「PR」に出す。確認待ちの間は、その下に、次に状態を確かめる時刻を添える。
 * 段階、時間、金額は、状況のタブの回に出す。
 * 進行中は、「状態」の値の下に、一覧の行と同じ段階と経った時間を出す。
 * 項目が進まない理由(失敗、一時停止、着手できない、ファクトリーが決めた中止)は、状況のタブの本文の先頭の知らせの帯(`StallNotice`)に出す。
 * 見出しの下のタブで、説明(`/items/$id`)、状況(`/items/$id/runs`)、作業ログ(`/items/$id/log`)を切り替える。調査とレビューの項目は、説明と状況の間に結果(`/items/$id/result`)を持つ。
 * 作業ログのタブは、実行1つ分のエージェントの出力を、古い順に並べる(`WorkLogView`)。見せる実行は、URL の問い合わせ `run` で決まり、省くと、いちばん新しい実行である。
 * 結果のタブは、確認待ちと完了のときだけ、いちばん新しい実行の報告を出す(`resultViewOf`)。状況のタブの回は、その報告へ移る一行だけを出す。
 *
 * @param tab 描くタブ。
 * @param runs 作業項目の実行。新しい順。
 * @param fixLimit 直しの上限。ファクトリーの状態が読めていなければ undefined で、直しの分母を省く。
 * @param autoRun 自動進行が入っているか。ファクトリーの状態が読めていなければ undefined。並んでいる依頼が始まらない理由に使う。
 * @param nextPullRequestCheckAt 次に PR の状態を確かめる時刻(ISO 8601)。ファクトリーの状態が読めていないか、まだ知らなければ null か undefined で、時刻の文を省く。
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
  fixLimit,
  autoRun,
  nextPullRequestCheckAt,
  ciFiles,
  workLog,
  focusLastStatement,
  onSelectLogRun,
}: {
  tab: DetailTab;
  item: WorkItemDetail;
  runs: readonly Run[];
  products: readonly ProductOption[];
  fixLimit: number | undefined;
  autoRun: boolean | undefined;
  nextPullRequestCheckAt: string | null | undefined;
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
      fixLimit={fixLimit}
      autoRun={autoRun}
      nextPullRequestCheckAt={nextPullRequestCheckAt}
      ciFiles={ciFiles}
      workLog={workLog}
      focusLastStatement={focusLastStatement}
      onSelectLogRun={onSelectLogRun}
    />
  );
}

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

function WorkItemDetailView({
  tab,
  item,
  runs,
  products,
  fixLimit,
  autoRun,
  nextPullRequestCheckAt,
  ciFiles,
  workLog,
  focusLastStatement,
  onSelectLogRun,
}: {
  tab: DetailTab;
  item: WorkItemDetail;
  runs: readonly Run[];
  products: readonly ProductOption[];
  fixLimit: number | undefined;
  autoRun: boolean | undefined;
  nextPullRequestCheckAt: string | null | undefined;
  ciFiles: CiFilesData | null;
  workLog: WorkLogData | null;
  focusLastStatement: boolean;
  onSelectLogRun: (runId: string) => void;
}) {
  const run = currentRunOf(item.status, runs);
  // 要件か設計の確認を待っている実行。あれば、「要件の確認」「設計の確認」の節を出し、その回の文書の閉じた行は出さない。
  const gate = gateOf(runs);
  // 設計の確認から、要件をやり直せるとき。「要件からやり直す」を出す。
  const requirementsRedoTarget = requirementsRedoTargetOf(gate);
  const tabs = detailTabsOf(item.kind);
  // 時計は、時刻とともに変わる文(進んでいる実行の時間、一時停止の解除の時刻)を出すときだけ動かす。
  // 次に確かめる時刻と、受け取りを再開する時刻は、今日かどうかを書き分けるので、出すときは動かす。
  const now = useMinuteClock(
    runs.some(hasClockText) ||
      (item.status === "in_review" && nextPullRequestCheckAt != null) ||
      item.commentIntakeResumesAt !== null,
  );
  // 知らせの帯の文と、「状態」の値の下の文は、一覧の行と同じ関数で決める。待機中は、今の実行を持たない(currentRunOf)。
  const itemWithRun = {
    kind: item.kind,
    status: item.status,
    startBlocker: item.startBlocker,
    run: run ?? null,
    changeRequestQueued: item.changeRequest !== null,
    // 着手する前に、Issue が閉じられて中止になった項目は、帯が、その理由を言う。
    cancelReason: item.cancelReason,
    // 入力待ちは、人が答えた後は、続きの枠を待っていることを、帯が言う。
    inputState: item.inputRequest?.state ?? null,
    // 人が頼んでいない依頼は、自動進行が切れているか、使用率などで止められていると始まらない。帯が、その理由を言う。
    changeRequestWait: changeRequestWaitOf(item.changeRequest, autoRun),
  };
  const pullRequest = currentPullRequestOf(run);
  const risk = currentRiskOf(item.status, runs);
  const nextCheckText = nextPullRequestCheckText(
    item.status,
    nextPullRequestCheckAt,
    new Date(now),
  );
  // 変更不要で完了にした項目と、PR が終わって完了にしたレビューの項目は、進まない理由を持たない。完了の理由を、同じ帯に出す(`doneReasonText`)。一覧の行は変えない。
  // 再レビューを待つ待機中のレビューの項目も、進まない理由を持たない。待っていることを、同じ帯に出す(`rereviewPendingText`)。
  const stallReason = stallBandTextOf(itemWithRun, now);
  const stallText =
    stallReason ?? doneReasonText(item) ?? rereviewPendingText(item);
  const stallLabel =
    stallReason !== undefined
      ? "進まない理由"
      : item.status === "done"
        ? "完了の理由"
        : "再レビューの待ち";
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
  const progress = progressNoteOf(itemWithRun, fixLimit);
  const edit = useScreenDialog();
  const requestDialog = useScreenDialog();
  const gateRedoDialog = useScreenDialog();
  const requirementsRedoDialog = useScreenDialog();
  const closeAndRetryDialog = useScreenDialog();
  const closeAndCancelDialog = useScreenDialog();
  const withdrawDialog = useScreenDialog();
  // 状態の操作の組。修正依頼のダイアログが、依頼に成功して閉じたときに、入れ替わった操作へフォーカスを移す。
  const actionsGroup = useRef<HTMLDivElement>(null);
  // 完了と中止の項目には、もう依頼を出せない。残った依頼の下書きは捨てる。
  useDropStaleChangeRequestDraft(item.id, item.status);
  // 入力待ちでなくなった項目と、別の止まりに書いた補足の下書きは捨てる。
  useDropStaleInputNoteDraft(
    item.id,
    item.status === "awaiting_input" ? (item.inputRequest?.id ?? null) : null,
  );
  // 状況のタブで人が開閉した回。画面が持つので、タブを移っても、読み直しても残る。
  const [toggledAttempts, setToggledAttempts] = useState<
    ReadonlyMap<string, boolean>
  >(() => new Map());
  const toggleAttempt = useCallback((runId: string, open: boolean) => {
    setToggledAttempts((current) => new Map(current).set(runId, open));
  }, []);
  // 作業ログのタブの、行と起動の区切りの開閉の状態。値は、開いているか。鍵は `<実行の ID>:<行の位置>` と、`<実行の ID>:section:<起動の行の位置>`。
  // 人が開閉した行と区切り、初めて見せた区切りの開閉だけが入る。画面が持つので、タブを移っても、読み直しても残る。
  const [logStates, setLogStates] = useState<ReadonlyMap<string, boolean>>(
    () => new Map(),
  );
  const toggleLogEntry = useCallback((key: string, open: boolean) => {
    setLogStates((current) => new Map(current).set(key, open));
  }, []);
  const recordLogSections = useCallback(
    (record: ReadonlyMap<string, boolean>) => {
      setLogStates((current) => withRecordedStates(current, record));
    },
    [],
  );
  const reduceMotion = usePrefersReducedMotion();
  // 調査結果のタブの目次。報告の章と節を並べる。項目が3つに満たないときと、報告がないときは、出さない(`reportOutlineOf`)。
  // 報告を描けず、代わりの文を出したときも、出さない。代わりの文には、移る先の見出しがないため。
  // 現在地の印の状態は、目次の部品(`ReportOutline`)が持つ。ここで持つと、スクロールのたびに、画面全体と報告を描き直すため。
  const resultView = resultViewOf(item, runs);
  const [failedRunId, setFailedRunId] = useState<string | null>(null);
  const outlineEntries =
    tab === "result" ? outlineEntriesFor(resultView, failedRunId) : NO_OUTLINE;
  // 直前の画面がわからないとき(直接開いたときなど)に、「戻る」で移る上の階層。項目の状態が並ぶタブにする。
  const { status, findingFixWait } = item;
  const parent = useMemo<ScreenLink>(
    () => ({
      title: "作業項目",
      href: listPathOfItem({ status, findingFixWait }),
    }),
    [status, findingFixWait],
  );
  // 消した後は、「戻る」と同じ一覧へ移る。
  const back = useBackTarget(parent);
  const deleteItem = useDeleteWorkItem({
    id: item.id,
    title: item.title,
    productId: item.productId,
    tab: tabOfItem({ status, findingFixWait }),
    backHref: back.href,
  });
  // 今の実行が修正の実行なら、中止しても元に戻せない(項目は確認待ちに戻る)。
  const actionTarget = {
    id: item.id,
    title: item.title,
    revising: isRevisionRun(run),
  };
  const hold = useItemAction(actionTarget, "hold");
  const release = useItemAction(actionTarget, "release");
  const pause = useItemAction(actionTarget, "pause");
  const resume = useItemAction(actionTarget, "resume");
  const cancel = useItemAction(actionTarget, "cancel");
  const retry = useItemAction(actionTarget, "retry");
  const withdraw = useItemAction(actionTarget, "withdraw");
  // 調査の結果を完了にする。画面が見せた結果の実行の ID を送り、やり直して替わった結果を、読まずに完了にしない。
  const confirm = useConfirmAction(item.id, item.confirmRunId);
  // GitHub のコメントを含む依頼は、取り消すと、そのコメントをもう受け取らない。確認を出してから取り消す。
  const { setOpen: setWithdrawOpen } = withdrawDialog;
  const queuedHasGithub =
    item.changeRequest !== null && hasGithubEntry(item.changeRequest.entries);
  const withdrawControl = useMemo<ActionControl>(
    () =>
      queuedHasGithub
        ? {
            saving: withdraw.saving,
            pending: withdraw.pending,
            start: async () => setWithdrawOpen(true),
          }
        : withdraw,
    [queuedHasGithub, withdraw, setWithdrawOpen],
  );
  const { setOpen: setRequestOpen } = requestDialog;
  const { setOpen: setRedoOpen } = gateRedoDialog;
  const { setOpen: setRequirementsRedoOpen } = requirementsRedoDialog;
  // 「修正依頼」は、API を呼ばずに、ダイアログを開く。
  const requestChanges = useMemo<ActionControl>(
    () => ({
      saving: false,
      pending: false,
      start: async () => setRequestOpen(true),
    }),
    [setRequestOpen],
  );
  const { setOpen: setCloseAndRetryOpen } = closeAndRetryDialog;
  // 確認待ちの「やり直す」も、確認のダイアログを開く。PR を閉じるので、押しただけでは進めない。
  const closeAndRetry = useMemo<ActionControl>(
    () => ({
      saving: false,
      pending: false,
      start: async () => setCloseAndRetryOpen(true),
    }),
    [setCloseAndRetryOpen],
  );
  const { setOpen: setCloseAndCancelOpen } = closeAndCancelDialog;
  // 確認待ちの「中止」も、確認のダイアログを開く。PR を閉じるので、押しただけでは進めない。
  const closeAndCancel = useMemo<ActionControl>(
    () => ({
      saving: false,
      pending: false,
      start: async () => setCloseAndCancelOpen(true),
    }),
    [setCloseAndCancelOpen],
  );
  const controls = useMemo(
    () => ({
      hold,
      release,
      pause,
      resume,
      cancel,
      retry,
      requestChanges,
      closeAndRetry,
      closeAndCancel,
      withdraw: withdrawControl,
      confirm,
    }),
    [
      hold,
      release,
      pause,
      resume,
      cancel,
      retry,
      requestChanges,
      closeAndRetry,
      closeAndCancel,
      withdrawControl,
      confirm,
    ],
  );
  const resumeHidden = hidesResume(run);
  const request = requestAvailabilityOf(item);
  const actions = useMemo(
    () =>
      itemActionsOf(
        item.status,
        resumeHidden,
        request,
        item.confirmRunId !== null,
      ),
    [item.status, resumeHidden, request, item.confirmRunId],
  );
  // 帯には2つまで置く。収まらない分は、「…」のメニューへ移す。⌘K には、どちらの操作も並べる。
  const { bar, overflow } = useMemo(
    () => splitActionsForBar(actions),
    [actions],
  );
  // コマンドは、始める関数だけを見る。保存中の表示が替わるたびに、コマンドを作り直さないため。
  const starts = useMemo(
    () => ({
      hold: hold.start,
      release: release.start,
      pause: pause.start,
      resume: resume.start,
      cancel: cancel.start,
      retry: retry.start,
      requestChanges: requestChanges.start,
      closeAndRetry: closeAndRetry.start,
      closeAndCancel: closeAndCancel.start,
      withdraw: withdrawControl.start,
      confirm: confirm.start,
    }),
    [
      hold.start,
      release.start,
      pause.start,
      resume.start,
      cancel.start,
      retry.start,
      requestChanges.start,
      closeAndRetry.start,
      closeAndCancel.start,
      withdrawControl.start,
      confirm.start,
    ],
  );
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
        {
          id: "delete",
          label: "この項目を削除",
          icon: Trash2Icon,
          keywords: ["削除", "delete"],
          onSelect: deleteItem,
        },
      ],
    }),
    [actions, starts, deleteItem],
  );

  return (
    <>
      <Page
        back={parent}
        // 状態の操作(帯には最大2つ)、「編集」、「…」を、320px の幅でも1行に収めるため、狭い幅では「戻る」を矢印だけにする。
        compactBack
        title={item.title}
        aside={
          // 広い幅では、右の欄は画面に貼り付く。属性の下に目次を置き、欄の高さが画面を超えたときは、目次だけを欄の中で流す。
          <div className="flex flex-col @3xl:max-h-[calc(100svh-3.25rem)]">
            <div className="shrink-0">
              <Properties
                item={item}
                products={products}
                pullRequest={pullRequest}
                risk={risk}
                nextCheckText={nextCheckText}
                progress={progress}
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
        tabs={
          <PageTabs
            label="作業項目"
            tabs={tabs.map((name) => ({
              label: tabLabel(name, item.kind),
              link: tabLink(name, item.id),
            }))}
            current={tabs.indexOf(tab)}
          />
        }
        toolbar={
          // 項目全体への操作なので、タイトルの列ではなく、上の帯に小さく置く。
          // 狭い幅(sm 未満)では、「編集」をアイコンだけにする。状態の操作は、今の状態から何ができるかを伝える名前なので、文字を残す。
          // 帯の右端に寄せて並べるので、操作のボタンが入れ替わっても、「編集」と「…」の位置は変わらない。
          // 狭い幅では、間も詰める。320px の幅で、2つの状態の操作の文字を残したまま収めるため。
          <div className="flex items-center gap-1 max-sm:gap-0.5">
            {/* 状態でできる操作。状態が変わったら、変わる部分を不透明度で入れ替える。「中止」が残る間は、「中止」を動かさない(ActionButtons)。 */}
            <ActionButtons
              actions={bar}
              controls={controls}
              groupRef={actionsGroup}
            />
            {/* 確認待ちと完了の調査は、問いと結果が食い違わないよう、編集できない。置かずに、断られる操作を見せない。 */}
            {!isReportEntry(item) && (
              <Button
                asChild
                variant="ghost"
                size="sm"
                className={cn(
                  "text-[13px] max-sm:size-8 max-sm:has-[>svg]:px-0",
                  MOTION_BUTTON_TRANSITION,
                )}
              >
                <m.button
                  type="button"
                  onClick={() => edit.setOpen(true)}
                  {...tapMotion(reduceMotion)}
                >
                  <PencilIcon className="size-3.5 text-muted-foreground" />
                  {/* 名前は sr-only の文字で保ち、aria-label は重ねない。 */}
                  <span className="max-sm:sr-only">編集</span>
                </m.button>
              </Button>
            )}
            {/* 帯に収まらない状態の操作は、削除の前に並べる。確認のダイアログを開く操作なので、メニューが閉じ終えてから開く。 */}
            {/* 削除を選ぶと一覧へ移る。消した項目の行はもう一覧にないので、フォーカスは一覧の見出しへ移る。 */}
            <MoreActionsMenu
              label="その他の操作"
              actions={[
                ...overflow.map((action) => ({
                  id: action,
                  label: ITEM_ACTION_LABELS[action],
                  icon: ACTION_ICONS[action],
                  opensDialog: OPENS_DIALOG.has(action),
                  onSelect: starts[action],
                })),
                {
                  id: "delete",
                  label: "削除",
                  icon: Trash2Icon,
                  destructive: true,
                  onSelect: deleteItem,
                },
              ]}
            />
          </div>
        }
      >
        {/* 見出しのまとまりから本文までの間は、ほかの画面の最初の節までの間とそろえる(docs/ui/principles.md の「見出し」)。 */}
        <div className="mt-9">
          {tab === "description" ? (
            <Description source={item.description} />
          ) : tab === "result" ? (
            <>
              {/* 広い幅では、目次は右の欄にある。狭い幅だけ、タブの直下に、閉じた目次を置く。 */}
              {outlineEntries.length > 0 && (
                <div className="mb-6 @3xl:hidden">
                  <ReportOutline variant="inline" entries={outlineEntries} />
                </div>
              )}
              <Result
                itemId={item.id}
                view={resultView}
                kind={item.kind}
                canRetry={actions.includes("retry")}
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
            <>
              {/* 項目が進まない理由。説明のタブは項目の中身を持つので、進み具合と同じ状況のタブにだけ出す。 */}
              <StallNotice
                status={item.status}
                text={stallText}
                label={stallLabel}
                items={configIssueItems}
                omittedText={omittedIssuesText}
                target={target}
              />
              {/* 入力待ちのカード。止まった項目の、エージェントの最後の文と、確かめたことを見せ、補足を受けて「続ける」。 */}
              <InputRequestCard
                itemId={item.id}
                status={item.status}
                stop={item.inputRequest}
                fromIssue={item.issue !== null}
              />
              {/* 足した後に、元の Issue の本文が編集されたか、コメントが付いたときの知らせ。変わった中身は出さず、GitHub へのリンクと「確認済みにする」を置く。 */}
              {item.issue !== null && (
                <IssueChangeSection item={item} issue={item.issue} />
              )}
              {/* GitHub のコメントの受け取りの知らせ。止めた訳と戻し方、または回数の上限で待つ訳と再開の時刻を出す。 */}
              <IntakeNotice
                notice={commentIntakeNotice(
                  item.commentIntake,
                  item.commentIntakeResumesAt,
                  new Date(now),
                )}
              />
              {/* PR が既定のブランチと衝突しているときの知らせ。マージできないことと、頼み方を出し、頼める項目には「衝突の解消を頼む」を置く。帯には出さない。 */}
              <ConflictNotice
                itemId={item.id}
                notice={pullRequestConflictNotice(
                  { ...item, run: run ?? null },
                  `「${PULL_REQUEST_CONFLICT_ASK_LABEL}」を押す`,
                )}
              />
              {/* CI のファイルの変更で止めた実行の、触れたファイルと「承認して進める」。承認した後の読み直しで、高さごと消える。 */}
              {/* 止めたコミットが替わったときと、読めなかった表示との間では、節を残し、中身をその場で置き換える(key を替えない)。 */}
              <AnimatePresence initial={false}>
                {ciFiles !== null && (
                  <HeightReveal key="ci-files">
                    <CiFilesSection itemId={item.id} data={ciFiles} />
                  </HeightReveal>
                )}
              </AnimatePresence>
              {/* 要件か設計の門で止めた実行の文書と「この要件で進める」「この設計で進める」。承認した後の読み直しで、高さごと消える。 */}
              <AnimatePresence initial={false}>
                {gate !== undefined && (
                  <HeightReveal key="gate-review">
                    <GateReviewSection
                      itemId={item.id}
                      gate={gate}
                      onRedo={() => setRedoOpen(true)}
                      onRedoFromRequirements={
                        requirementsRedoTarget === undefined
                          ? undefined
                          : () => setRequirementsRedoOpen(true)
                      }
                    />
                  </HeightReveal>
                )}
              </AnimatePresence>
              <RunAttempts
                itemId={item.id}
                runs={runs}
                queued={item.changeRequest}
                toggled={toggledAttempts}
                onToggle={toggleAttempt}
                fixLimit={fixLimit}
                itemStatus={item.status}
                rereviewPending={item.rereviewPending}
                itemKind={item.kind}
                currentPrUrl={pullRequest?.url ?? null}
                originNumber={item.originItem?.number ?? null}
                shownStopId={
                  shownInputRequest(item.status, item.inputRequest)?.id ?? null
                }
                gate={
                  gate === undefined
                    ? null
                    : { runId: gate.run.id, document: gate.document }
                }
                now={now}
              />
            </>
          )}
        </div>
      </Page>
      {/* 開閉の状態はこの画面が持つ。画面を移ると、部品ごと外れて閉じる。 */}
      <EditWorkItemDialog item={item} products={products} dialog={edit} />
      <GateRedoDialog
        itemId={item.id}
        target={redoTargetOf(gate)}
        dialog={gateRedoDialog}
      />
      <GateRedoDialog
        itemId={item.id}
        target={requirementsRedoTarget}
        dialog={requirementsRedoDialog}
      />
      <RequestChangesDialog
        itemId={item.id}
        runs={runs}
        queued={item.changeRequest !== null}
        dialog={requestDialog}
        focusActions={() => focusCurrentAction(actionsGroup.current)}
      />
      <WithdrawChangeRequestDialog
        dialog={withdrawDialog}
        onConfirm={() => {
          withdrawDialog.setOpen(false);
          void withdraw.start();
        }}
        focusActions={() => focusCurrentAction(actionsGroup.current)}
      />
      <ClosePullRequestDialog
        mode="retry"
        itemId={item.id}
        prNumber={pullRequest?.number ?? null}
        dialog={closeAndRetryDialog}
        focusActions={() => focusCurrentAction(actionsGroup.current)}
      />
      <ClosePullRequestDialog
        mode="cancel"
        itemId={item.id}
        prNumber={pullRequest?.number ?? null}
        dialog={closeAndCancelDialog}
        focusActions={() => focusCurrentAction(actionsGroup.current)}
      />
    </>
  );
}
