import {
  CircleOffIcon,
  PlayIcon,
  RotateCwIcon,
  Settings2Icon,
  ShieldAlertIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from "lucide-react";
import { type ReactNode, useId } from "react";

import {
  DisclosureBody,
  DisclosureButton,
} from "@/client/components/disclosure";
import { BelowFieldReveal } from "@/client/components/form-feedback";
import { Phrases } from "@/client/components/phrases";
import { RowListItem } from "@/client/components/row-list";
import type { ProductScheduledCheckRow } from "@/client/features/products/api/products-api";
import { RowActionButton } from "@/client/features/products/components/row-action-button";
import { RowNotice } from "@/client/features/products/components/row-notice";
import { RowPresence } from "@/client/features/products/components/row-presence";
import { ScheduledCheckText } from "@/client/features/products/components/scheduled-check-command";
import { ScheduledCheckResults } from "@/client/features/products/components/scheduled-check-results";
import { useLeavingScheduledCheck } from "@/client/features/products/hooks/use-leaving-scheduled-check";
import { useScheduledCheckActions } from "@/client/features/products/hooks/use-scheduled-check-actions";
import { REPOSITORY_RECHECK_TEXT } from "@/client/features/products/lib/repository-blocker-text";
import { focusScheduledCheckIfLost } from "@/client/features/products/lib/scheduled-check-focus";
import {
  canRunScheduledCheck,
  COMMAND_CHANGED_TITLE,
  scheduledCheckAttentionText,
  scheduledCheckDescription,
  scheduledCheckKey,
  scheduledCheckNoteText,
  scheduledCheckProgressTexts,
  scheduledCheckSettingText,
  scheduledCheckStateText,
  scheduledCheckSubject,
  scheduledCheckSwitchText,
} from "@/client/features/products/lib/scheduled-check-form";
import { useMinuteClock } from "@/client/hooks/use-minute-clock";
import { usePendingDelay } from "@/client/hooks/use-pending-delay";
import { cn } from "@/client/lib/utils";

type Actions = ReturnType<typeof useScheduledCheckActions>;

// 行の中の操作のある部分を、高さごと出し入れする。下の行を飛ばさず、縮む間は触れなくする。
function RowPartReveal({
  show,
  children,
}: {
  show: boolean;
  children: ReactNode;
}) {
  return (
    <BelowFieldReveal show={show}>
      <RowPresence>{children}</RowPresence>
    </BelowFieldReveal>
  );
}

/** 行のプロダクトの、設定のファイルを読み直す操作と、読んでいるか。 */
export type RowRefresh = {
  readonly busy: boolean;
  readonly refresh: () => Promise<void>;
};

// 閉じた行にも出す、流すか、前の結果、次の時刻と、人の手が要る理由。
function RowSummary({
  row,
  showNote,
}: {
  row: ProductScheduledCheckRow;
  showNote: boolean;
}) {
  // 予定の時刻が来ると、次の時刻が「まもなく流します」に変わる。中身の変わらない読み直しでは描き直さないので、時計を動かす。
  const now = new Date(useMinuteClock(true));
  const { last, next } = scheduledCheckProgressTexts(row, now);
  const note = scheduledCheckNoteText(row);
  const needsAttention = scheduledCheckAttentionText(row) !== null;
  return (
    <div className="pl-7 text-[13px] leading-5 text-muted-foreground">
      <p className="flex flex-wrap gap-x-3">
        {/* 流す確認は、文字の色でも見分けやすくする。語があるので、色だけには頼らない。 */}
        <span
          className={cn(row.setting?.enabled === true && "text-foreground")}
        >
          {scheduledCheckSwitchText(row.setting)}
        </span>
        {last !== null && <span>{last}</span>}
        {next !== null && <span>{next}</span>}
      </p>
      <BelowFieldReveal show={note !== null && showNote}>
        <p
          className={cn(
            "flex gap-1.5 pt-0.5 text-pretty",
            needsAttention && "font-medium text-foreground",
          )}
        >
          {needsAttention && (
            <TriangleAlertIcon
              aria-hidden="true"
              className="mt-[3px] size-3.5 shrink-0"
            />
          )}
          <span className="min-w-0">
            {note !== null && <Phrases text={note} />}
          </span>
        </p>
      </BelowFieldReveal>
    </div>
  );
}

// 開いた中の、読むだけの文。登録がなければ、認めたコマンドだけを出す。
function RowTexts({ row }: { row: ProductScheduledCheckRow }) {
  const command = row.registration?.run ?? row.setting?.approvedCommand;
  return (
    <dl className="flex flex-col gap-2 pt-1 pr-4 pb-3 pl-11">
      {command !== undefined && (
        <ScheduledCheckText label="コマンド" text={command} mono />
      )}
      {row.registration !== null && (
        <ScheduledCheckText
          label="問題があったときの頼み"
          text={row.registration.prompt}
        />
      )}
      <div className="text-[13px]">
        <dt className="text-muted-foreground">流し方</dt>
        <dd className="mt-1 leading-5">
          {row.setting === null
            ? "まだ設定していません"
            : scheduledCheckSettingText(row.setting)}
        </dd>
      </div>
      <ScheduledCheckResults row={row} />
    </dl>
  );
}

function RunButton({
  row,
  actions,
}: {
  row: ProductScheduledCheckRow;
  actions: Actions;
}) {
  const requesting = actions.saving === "run";
  return (
    // 狭い幅での上の文との隙間は、出し入れする中身に持たせる。外に持たせると、消えた後に隙間が残るため。
    // スマホではボタンが出ないので、`empty:hidden` で隙間ごと消す。
    <div className="shrink-0 pt-2 pl-7 empty:hidden @lg:pt-0 @lg:pl-0">
      <RowActionButton
        size="xs"
        icon={PlayIcon}
        pending={requesting && actions.pending}
        pendingText="頼んでいます"
        aria-busy={requesting || undefined}
        aria-label={`${scheduledCheckSubject(row)} をすぐに流す`}
        onClick={actions.run}
      >
        すぐに流す
      </RowActionButton>
    </div>
  );
}

function RecheckButton({
  row,
  refresh,
}: {
  row: ProductScheduledCheckRow;
  refresh: RowRefresh;
}) {
  const pending = usePendingDelay(refresh.busy);
  return (
    <RowActionButton
      size="xs"
      icon={RotateCwIcon}
      pending={pending}
      pendingText="確かめ中"
      aria-busy={refresh.busy || undefined}
      aria-label={`${scheduledCheckSubject(row)} の定期の確認を再確認`}
      onClick={() => {
        void refresh
          .refresh()
          .then(() => focusScheduledCheckIfLost(scheduledCheckKey(row)));
      }}
    >
      {REPOSITORY_RECHECK_TEXT}
    </RowActionButton>
  );
}

// 開いた中の末尾の、状態ごとの操作。コマンドが変わった行の操作は、帯に置く。
function RowActions({
  row,
  refresh,
  onEdit,
  actions,
}: {
  row: ProductScheduledCheckRow;
  refresh: RowRefresh;
  onEdit: () => void;
  actions: Actions;
}) {
  const canEdit = row.state === "ready" || row.state === "unset";
  const canDelete =
    row.state === "not_in_config" || (canEdit && row.setting !== null);
  const subject = scheduledCheckSubject(row);
  const editText = row.setting === null ? "設定" : "変更";
  return (
    <div className="flex flex-wrap gap-2 pr-4 pb-3 pl-11 empty:hidden">
      {canEdit && (
        <RowActionButton
          key="edit"
          size="xs"
          icon={Settings2Icon}
          aria-label={`${subject} の流し方を${editText}`}
          onClick={onEdit}
        >
          {editText}
        </RowActionButton>
      )}
      {canDelete && (
        <RowActionButton
          key="delete"
          size="xs"
          icon={Trash2Icon}
          aria-label={`${subject} の設定を削除`}
          onClick={() => {
            void actions.remove();
          }}
        >
          設定を削除
        </RowActionButton>
      )}
      {!canEdit && !canDelete && (
        <>
          <RecheckButton key="recheck" row={row} refresh={refresh} />
          <SwitchOffButton size="xs" row={row} actions={actions} />
        </>
      )}
    </div>
  );
}

// 入の流し方を、認め直しや読み直しを待たずに切にするボタン。
// 切にしないと、ファイルのコマンドが認めたものに戻ったときに、また流れる対象になるため。
function SwitchOffButton({
  size,
  row,
  actions,
}: {
  size: "sm" | "xs";
  row: ProductScheduledCheckRow;
  actions: Actions;
}) {
  if (row.setting?.enabled !== true) return null;
  const saving = actions.saving === "switch_off";
  return (
    <RowActionButton
      size={size}
      icon={CircleOffIcon}
      pending={saving && actions.pending}
      pendingText="保存中"
      aria-busy={saving || undefined}
      aria-label={`${scheduledCheckSubject(row)} を切にする`}
      onClick={actions.switchOff}
    >
      切にする
    </RowActionButton>
  );
}

// コマンドが変わった行の帯。前に認めたものと、今のものを並べ、人の承認を求める。
// 認めると、流し方はそのまま新しいコマンドに掛かるので、押す前に見せる。
function CommandChangedNotice({
  row,
  actions,
}: {
  row: ProductScheduledCheckRow;
  actions: Actions;
}) {
  const approving = actions.saving === "approve";
  const subject = scheduledCheckSubject(row);
  return (
    <RowNotice
      icon={ShieldAlertIcon}
      subject={subject}
      title={COMMAND_CHANGED_TITLE}
      actions={
        <>
          <RowActionButton
            size="sm"
            pending={approving && actions.pending}
            pendingText="保存中"
            aria-busy={approving || undefined}
            aria-label={`${subject} の新しいコマンドを認める`}
            onClick={actions.approve}
          >
            新しいコマンドを認める
          </RowActionButton>
          <SwitchOffButton size="sm" row={row} actions={actions} />
        </>
      }
    >
      <dl className="grid gap-2">
        <ScheduledCheckText
          label="前に認めたコマンド"
          text={row.setting?.approvedCommand ?? ""}
          mono
        />
        <ScheduledCheckText
          label="今のコマンド"
          text={row.registration?.run ?? ""}
          mono
        />
        {row.setting !== null && (
          <ScheduledCheckText
            label="認めた後の流し方"
            text={scheduledCheckSettingText(row.setting)}
          />
        )}
      </dl>
    </RowNotice>
  );
}

/**
 * 定期の確認の画面の、確認1つの行。
 *
 * 閉じたままで、名前、プロダクト、リポジトリ、流すか、前の結果、次の時刻、人の手が要る理由が分かる。「すぐに流す」も、閉じたまま押せる。
 * 名前のボタンで開くと、コマンドと頼みの全文、流し方、最近の結果、状態ごとの操作が出る。
 * コマンドが変わった行の承認は、開いた中の帯だけに置く。新しいコマンドを見ないまま、認められないようにするため。
 */
export function ScheduledCheckRow({
  row,
  open,
  onToggle,
  arrival,
  returnable,
  refresh,
  onEdit,
}: {
  row: ProductScheduledCheckRow;
  open: boolean;
  onToggle: () => void;
  /** 着いたときに、行の全体がフォーカスを受けるか。 */
  arrival: boolean;
  /** この行が足した作業項目から戻ったときに、行の名前がフォーカスを受けるか。通知などが指す確認へ着くときは、先に受けないよう偽にする。 */
  returnable: boolean;
  refresh: RowRefresh;
  onEdit: () => void;
}) {
  const bodyId = useId();
  const { rowRef, present } = useLeavingScheduledCheck(scheduledCheckKey(row));
  const actions = useScheduledCheckActions(row);
  const changed = row.state === "command_changed";
  // 結果のリンクから作業項目へ移って戻ると、行は閉じていてリンクがない。代わりに、行の名前がフォーカスを受ける。
  const itemPaths = row.results.flatMap(({ workItem }) =>
    workItem === null ? [] : [`/items/${workItem.id}`],
  );
  return (
    <RowListItem
      group={{
        name: scheduledCheckSubject(row),
        description: scheduledCheckDescription(row),
        arrival,
      }}
      below={
        <DisclosureBody bodyId={bodyId} show={open}>
          <RowPartReveal show={changed}>
            <div className="pb-2">
              <div className="border-b border-border">
                <CommandChangedNotice row={row} actions={actions} />
              </div>
            </div>
          </RowPartReveal>
          <RowTexts row={row} />
          <RowPartReveal show={!changed}>
            <RowActions
              row={row}
              refresh={refresh}
              onEdit={onEdit}
              actions={actions}
            />
          </RowPartReveal>
        </DisclosureBody>
      }
    >
      <div
        ref={rowRef}
        className="flex min-w-0 flex-1 flex-col @lg:flex-row @lg:items-center @lg:gap-3"
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-1">
            <DisclosureButton
              label={row.name ?? row.repository.fullName}
              aria-label={scheduledCheckSubject(row)}
              open={open}
              bodyId={bodyId}
              onToggle={onToggle}
              // 押したボタンが消えたときに、フォーカスを受ける目印(scheduled-check-focus.ts)。出ていく行は、受けない。
              data-scheduled-check={
                present ? scheduledCheckKey(row) : undefined
              }
              // 空の値は、どこから来ても受ける印になるので、項目がなければ付けない。
              data-arrival-focus={
                returnable && itemPaths.length > 0
                  ? itemPaths.join(" ")
                  : undefined
              }
              className="h-auto min-h-7 min-w-0 gap-3 text-left text-sm wrap-anywhere text-foreground"
            />
            <span className="w-full min-w-0 pl-7 text-[13px] wrap-anywhere text-muted-foreground @lg:w-auto @lg:pl-0">
              {row.product.name} · {row.repository.fullName}
            </span>
          </div>
          {/* 開いた中の帯が、同じ理由を見出しにするので、その間は重ねない。 */}
          <RowSummary row={row} showNote={!(open && changed)} />
        </div>
        <RowPartReveal show={canRunScheduledCheck(row)}>
          <RunButton row={row} actions={actions} />
        </RowPartReveal>
      </div>
    </RowListItem>
  );
}

/** 登録を読めていないリポジトリの行。何が登録されているかが分からないので、状態の文と「再確認」だけを出す。 */
export function UnreadRepositoryRow({
  row,
  refresh,
}: {
  row: ProductScheduledCheckRow;
  refresh: RowRefresh;
}) {
  const { rowRef, present } = useLeavingScheduledCheck(scheduledCheckKey(row));
  return (
    <RowListItem
      group={{
        name: scheduledCheckSubject(row),
        description: scheduledCheckStateText(row),
        arrival: false,
      }}
    >
      <div
        ref={rowRef}
        className="flex min-w-0 flex-1 items-center gap-3 text-[13px]"
      >
        <div className="flex min-w-0 flex-1 flex-col gap-x-3 @lg:flex-row @lg:items-center">
          {/* 「再確認」が消えたときに、フォーカスを受ける目印。出ていく行は、受けない。 */}
          <p
            data-scheduled-check={present ? scheduledCheckKey(row) : undefined}
            tabIndex={-1}
            className="min-w-0 wrap-anywhere outline-none"
          >
            {row.repository.fullName}
            <span className="ml-2 text-muted-foreground">
              {row.product.name}
            </span>
          </p>
          <p className="min-w-0 text-pretty text-muted-foreground">
            <Phrases text={scheduledCheckStateText(row)} />
          </p>
        </div>
        <RecheckButton row={row} refresh={refresh} />
      </div>
    </RowListItem>
  );
}
