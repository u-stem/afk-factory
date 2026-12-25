import {
  CalendarClockIcon,
  CircleOffIcon,
  PlayIcon,
  RotateCwIcon,
  Settings2Icon,
  ShieldAlertIcon,
  Trash2Icon,
} from "lucide-react";
import { useId, useState } from "react";

import {
  BelowFieldReveal,
  FieldError,
} from "@/client/components/form-feedback";
import { Phrases } from "@/client/components/phrases";
import { RowList, RowListItem } from "@/client/components/row-list";
import type {
  ProductDetail,
  ScheduledCheckRow,
} from "@/client/features/products/api/products-api";
import { RowActionButton } from "@/client/features/products/components/row-action-button";
import { RowNotice } from "@/client/features/products/components/row-notice";
import { RowStatusLine } from "@/client/features/products/components/row-status-line";
import { ScheduledCheckText } from "@/client/features/products/components/scheduled-check-command";
import { ScheduledCheckDialog } from "@/client/features/products/components/scheduled-check-dialog";
import { useLeavingScheduledCheck } from "@/client/features/products/hooks/use-leaving-scheduled-check";
import { useRefreshScheduledChecks } from "@/client/features/products/hooks/use-refresh-scheduled-checks";
import { useScheduledCheckActions } from "@/client/features/products/hooks/use-scheduled-check-actions";
import { REPOSITORY_RECHECK_TEXT } from "@/client/features/products/lib/repository-blocker-text";
import { focusScheduledCheckIfLost } from "@/client/features/products/lib/scheduled-check-focus";
import {
  canRunScheduledCheck,
  COMMAND_CHANGED_TITLE,
  scheduledCheckKey,
  scheduledCheckProgressTexts,
  scheduledCheckSettingText,
  scheduledCheckStateText,
  scheduledCheckSubject,
} from "@/client/features/products/lib/scheduled-check-form";
import { useScreenDialog } from "@/client/hooks/use-shared-dialog";

type Refresh = ReturnType<typeof useRefreshScheduledChecks>;
type Actions = ReturnType<typeof useScheduledCheckActions>;

// 行の中の、読むだけの文。登録がなければ、認めたコマンドだけを出す。
function RowTexts({ row }: { row: ScheduledCheckRow }) {
  // コマンドが変わった行は、前と今のコマンドを、下の帯に並べる。
  const command =
    row.state === "command_changed"
      ? undefined
      : (row.registration?.run ?? row.setting?.approvedCommand);
  const { last, next } = scheduledCheckProgressTexts(row, new Date());
  if (
    command === undefined &&
    row.registration === null &&
    last === null &&
    next === null
  ) {
    return null;
  }
  return (
    <dl className="grid gap-2 pr-4 pb-2 pl-11">
      {command !== undefined && (
        <ScheduledCheckText label="コマンド" text={command} mono />
      )}
      {row.registration !== null && (
        <ScheduledCheckText
          label="問題があったときの頼み"
          text={row.registration.prompt}
        />
      )}
      {last !== null && <ProgressText label="前に流した結果" text={last} />}
      {next !== null && <ProgressText label="次に流す時刻" text={next} />}
    </dl>
  );
}

// 流した様子の1行。短い文だけなので、箱の中を流さない。
function ProgressText({ label, text }: { label: string; text: string }) {
  return (
    <div className="flex flex-wrap gap-x-2 text-[13px] leading-5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{text}</dd>
    </div>
  );
}

// 行の下の小さな文に並べる、状態ごとの操作。
function RowActions({
  row,
  refresh,
  onEdit,
  actions,
}: {
  row: ScheduledCheckRow;
  refresh: Refresh;
  onEdit: () => void;
  actions: Actions;
}) {
  const subject = scheduledCheckSubject(row);
  const onRemove = () => {
    void actions.remove();
  };
  if (row.state !== "ready" && row.state !== "unset") {
    return row.state === "not_in_config" ? (
      <DeleteButton subject={subject} onRemove={onRemove} />
    ) : (
      <>
        <RowActionButton
          // 状態が替わったときに、別の操作のボタンを使い回して、フォーカスを残さない。
          key="recheck"
          size="xs"
          icon={RotateCwIcon}
          pending={refresh.pending}
          pendingText="確かめ中"
          aria-busy={refresh.refreshing || undefined}
          aria-label={`${subject} の定期の確認を再確認`}
          onClick={() => {
            void refresh
              .refresh()
              .then(() => focusScheduledCheckIfLost(scheduledCheckKey(row)));
          }}
        >
          {REPOSITORY_RECHECK_TEXT}
        </RowActionButton>
        <SwitchOffButton size="xs" row={row} actions={actions} />
      </>
    );
  }
  const text = row.setting === null ? "設定" : "変更";
  const requesting = actions.saving === "run";
  return (
    <>
      {canRunScheduledCheck(row) && (
        <RowActionButton
          key="run"
          size="xs"
          icon={PlayIcon}
          pending={requesting && actions.pending}
          pendingText="頼んでいます"
          aria-busy={requesting || undefined}
          aria-label={`${subject} をすぐに流す`}
          onClick={actions.run}
        >
          すぐに流す
        </RowActionButton>
      )}
      <RowActionButton
        key="edit"
        size="xs"
        icon={Settings2Icon}
        aria-label={`${subject} の流し方を${text}`}
        onClick={onEdit}
      >
        {text}
      </RowActionButton>
      {row.setting !== null && (
        <DeleteButton subject={subject} onRemove={onRemove} />
      )}
    </>
  );
}

function DeleteButton({
  subject,
  onRemove,
}: {
  subject: string;
  onRemove: () => void;
}) {
  return (
    <RowActionButton
      size="xs"
      icon={Trash2Icon}
      aria-label={`${subject} の設定を削除`}
      onClick={onRemove}
    >
      設定を削除
    </RowActionButton>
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
  row: ScheduledCheckRow;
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
  row: ScheduledCheckRow;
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

function ScheduledCheckRowItem({
  productId,
  row,
  refresh,
  onEdit,
}: {
  productId: string;
  row: ScheduledCheckRow;
  refresh: Refresh;
  onEdit: () => void;
}) {
  const { nameRef, present } = useLeavingScheduledCheck();
  const actions = useScheduledCheckActions(productId, row);
  const { fullName } = row.repository;
  return (
    <RowListItem
      group={{
        name: scheduledCheckSubject(row),
        description: scheduledCheckStateText(row),
        arrival: false,
      }}
      below={
        <>
          <RowTexts row={row} />
          {row.state === "command_changed" ? (
            <CommandChangedNotice row={row} actions={actions} />
          ) : (
            <RowStatusLine
              text={scheduledCheckStateText(row)}
              actions={
                <RowActions
                  row={row}
                  refresh={refresh}
                  onEdit={onEdit}
                  actions={actions}
                />
              }
            />
          )}
        </>
      }
    >
      <CalendarClockIcon
        aria-hidden="true"
        className="size-4 shrink-0 text-muted-foreground"
      />
      {/* 押したボタンが消えたときに、フォーカスを受ける目印(scheduled-check-focus.ts)。出ていく行は、受けない。 */}
      <p
        ref={nameRef}
        data-scheduled-check={present ? scheduledCheckKey(row) : undefined}
        tabIndex={-1}
        className="min-w-0 wrap-anywhere outline-none"
      >
        <span className="font-medium">{row.name ?? fullName}</span>
        {row.name !== null && (
          <span className="ml-2 text-[13px] text-muted-foreground">
            {fullName}
          </span>
        )}
      </p>
    </RowListItem>
  );
}

/**
 * プロダクトの設定の画面の「定期の確認」の節。
 *
 * 登録(名前、コマンド、頼み)は、リポジトリの設定のファイルにあり、ここでは読むだけで出す。人が決めるのは、流し方だけである。
 * 登録と、人が決めた流し方を、1つの行にまとめる。登録がファイルから消えた行と、ファイルを読めない行も出す。
 * 節を開いたときに、設定のファイルを読み直す(`useRefreshScheduledChecks`)。
 * 流した結果と次の時刻は、ファクトリーの状態の読み直しに合わせて新しくなる(`livePollingInterval`)。
 */
export function ScheduledChecksSection({
  product,
  rows,
}: {
  product: ProductDetail;
  rows: readonly ScheduledCheckRow[];
}) {
  const headingId = useId();
  const errorId = useId();
  const refresh = useRefreshScheduledChecks(product);
  const dialog = useScreenDialog();
  // ダイアログで流し方を決める行の、開いたときの姿。閉じた後も、次に開くまで残す。閉じる動きの間も中身を描くため。
  const [editing, setEditing] = useState<ScheduledCheckRow | null>(null);
  const empty = rows.length === 0;
  return (
    <section aria-labelledby={headingId} className="mt-9">
      {/* 節の見出しは、控えめな名前と区切り線にする。 */}
      <h2
        id={headingId}
        // 行がなくなったときに、フォーカスを受ける目印(scheduled-check-focus.ts)。
        data-scheduled-checks-heading=""
        tabIndex={-1}
        className="mb-1 text-[13px] font-semibold text-muted-foreground outline-none"
      >
        定期の確認
      </h2>
      <div className="border-t border-border pt-6">
        <p className="text-sm text-pretty text-muted-foreground">
          <Phrases text="リポジトリの設定のファイルに登録した確認を、決めた間隔で流すための設定です。問題が見つかると、作業項目を足します。" />
        </p>
        <BelowFieldReveal show={empty}>
          <p className="pt-3 text-sm text-pretty text-muted-foreground">
            定期の確認はまだありません。リポジトリの{" "}
            <code className="font-mono text-[13px]">
              .afk-factory/config.json
            </code>{" "}
            の <code className="font-mono text-[13px]">scheduledChecks</code>{" "}
            に書くと、ここに出ます。
          </p>
        </BelowFieldReveal>
        <RowList empty={empty}>
          {rows.map((row) => (
            <ScheduledCheckRowItem
              key={scheduledCheckKey(row)}
              productId={product.id}
              row={row}
              refresh={refresh}
              onEdit={() => {
                setEditing(row);
                dialog.setOpen(true);
              }}
            />
          ))}
        </RowList>
        <FieldError id={errorId} message={refresh.failure} />
      </div>
      {editing !== null && (
        <ScheduledCheckDialog
          // 前の行の保存が続いていても、別の行を決められるよう、行ごとに作り直す。
          key={scheduledCheckKey(editing)}
          productId={product.id}
          row={editing}
          dialog={dialog}
          onFocusLost={() =>
            focusScheduledCheckIfLost(scheduledCheckKey(editing))
          }
        />
      )}
    </section>
  );
}
