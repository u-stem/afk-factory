import {
  CalendarClockIcon,
  RotateCwIcon,
  Settings2Icon,
  ShieldAlertIcon,
  Trash2Icon,
} from "lucide-react";
import { useId } from "react";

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
import { useRefreshScheduledChecks } from "@/client/features/products/hooks/use-refresh-scheduled-checks";
import { useScheduledCheckActions } from "@/client/features/products/hooks/use-scheduled-check-actions";
import { REPOSITORY_RECHECK_TEXT } from "@/client/features/products/lib/repository-blocker-text";
import { focusScheduledCheckIfLost } from "@/client/features/products/lib/scheduled-check-focus";
import {
  COMMAND_CHANGED_TITLE,
  scheduledCheckKey,
  scheduledCheckStateText,
  scheduledCheckSubject,
} from "@/client/features/products/lib/scheduled-check-form";
import { useScreenDialog } from "@/client/hooks/use-shared-dialog";

type Refresh = ReturnType<typeof useRefreshScheduledChecks>;

// 行の中の、読むだけの文。登録がなければ、認めたコマンドだけを出す。
function RowTexts({ row }: { row: ScheduledCheckRow }) {
  // コマンドが変わった行は、前と今のコマンドを、下の帯に並べる。
  const command =
    row.state === "command_changed"
      ? undefined
      : (row.registration?.run ?? row.setting?.approvedCommand);
  if (command === undefined && row.registration === null) return null;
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
    </dl>
  );
}

// 行の下の小さな文に並べる、状態ごとの操作。
function RowActions({
  row,
  refresh,
  onEdit,
  onRemove,
}: {
  row: ScheduledCheckRow;
  refresh: Refresh;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const subject = scheduledCheckSubject(row);
  if (row.state !== "ready" && row.state !== "unset") {
    return row.state === "not_in_config" ? (
      <DeleteButton subject={subject} onRemove={onRemove} />
    ) : (
      <RowActionButton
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
    );
  }
  const text = row.setting === null ? "設定" : "変更";
  return (
    <>
      <RowActionButton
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

// コマンドが変わった行の帯。前に認めたものと、今のものを並べ、人の承認を求める。
function CommandChangedNotice({
  row,
  approve,
  approving,
  pending,
}: {
  row: ScheduledCheckRow;
  approve: () => void;
  approving: boolean;
  pending: boolean;
}) {
  const subject = scheduledCheckSubject(row);
  return (
    <RowNotice
      icon={ShieldAlertIcon}
      subject={subject}
      title={COMMAND_CHANGED_TITLE}
      actions={
        <RowActionButton
          size="sm"
          pending={pending}
          pendingText="保存中"
          aria-busy={approving || undefined}
          aria-label={`${subject} の新しいコマンドを認める`}
          onClick={approve}
        >
          新しいコマンドを認める
        </RowActionButton>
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
      </dl>
    </RowNotice>
  );
}

function ScheduledCheckRowItem({
  productId,
  row,
  refresh,
}: {
  productId: string;
  row: ScheduledCheckRow;
  refresh: Refresh;
}) {
  const dialog = useScreenDialog();
  const actions = useScheduledCheckActions(productId, row);
  const key = scheduledCheckKey(row);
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
            <CommandChangedNotice row={row} {...actions} />
          ) : (
            <RowStatusLine
              text={scheduledCheckStateText(row)}
              actions={
                <RowActions
                  row={row}
                  refresh={refresh}
                  onEdit={() => dialog.setOpen(true)}
                  onRemove={() => {
                    void actions.remove();
                  }}
                />
              }
            />
          )}
          {row.registration !== null && (
            <ScheduledCheckDialog
              productId={productId}
              row={row}
              dialog={dialog}
              onFocusLost={() => focusScheduledCheckIfLost(key)}
            />
          )}
        </>
      }
    >
      <CalendarClockIcon
        aria-hidden="true"
        className="size-4 shrink-0 text-muted-foreground"
      />
      {/* 押したボタンが消えたときに、フォーカスを受ける目印(scheduled-check-focus.ts)。 */}
      <p
        data-scheduled-check={key}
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
 * まだ何も流れないので、そのことを1行で出す。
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
  const empty = rows.length === 0;
  return (
    <section aria-labelledby={headingId} className="mt-9">
      {/* 節の見出しは、控えめな名前と区切り線にする。 */}
      <h2
        id={headingId}
        className="mb-1 text-[13px] font-semibold text-muted-foreground"
      >
        定期の確認
      </h2>
      <div className="border-t border-border pt-6">
        <p className="text-sm text-pretty text-muted-foreground">
          <Phrases text="リポジトリの設定のファイルに登録した確認を、決めた間隔で流すための設定です。" />
        </p>
        <p className="mt-1 text-sm text-pretty text-muted-foreground">
          <Phrases text="まだ流れません。今は、設定だけができます。" />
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
            />
          ))}
        </RowList>
        <FieldError id={errorId} message={refresh.failure} />
      </div>
    </section>
  );
}
