import { InfoIcon } from "lucide-react";

import { WrappedText } from "@/client/components/wrapped-text";
import type { Run } from "@/client/features/work-items/api/work-items-api";
import { NoteFormDialog } from "@/client/features/work-items/components/note-form-dialog";
import { useChangeRequestForm } from "@/client/features/work-items/hooks/use-change-request-form";
import {
  REQUEST_CONTENT_LABEL,
  revisionStreakNotice,
} from "@/client/features/work-items/lib/revision";
import { useFormDialogLifecycle } from "@/client/hooks/use-form-dialog-lifecycle";
import type { useScreenDialog } from "@/client/hooks/use-shared-dialog";

/** 入力欄の見本。直してほしいことと、質問を1つずつ挙げる。 */
const REQUEST_PLACEHOLDER = [
  "例: 在庫が0個なら「在庫なし」と出す",
  "例: 在庫はどこで数えていますか",
].join("\n");

/** 依頼が並んでいないときの、ダイアログの説明。 */
const DESCRIPTION =
  "直してほしいことや質問を書いてください。質問にはコードを変えずに回答します。";

/** 依頼が並んでいるときの、ダイアログの説明。新しい依頼は作らず、並んでいる依頼の末尾に足す。 */
const QUEUED_DESCRIPTION =
  "並んでいる修正依頼にこの内容を追加します。実行を始める前なのでまとめて扱います。";

/**
 * 修正依頼と質問のダイアログ。詳細の画面の「修正依頼・質問」から開く。
 *
 * 形と動きは、編集のダイアログと同じにする。入力は下書きとして残り、「破棄」で捨てる。
 * 依頼に成功したら、画面の読み直しを待ってから閉じる。成功はトーストで知らせない。
 * 閉じると、上の帯に「依頼の取り消し」が加わり(並んでいたときは、並んだ依頼に中身が足され)、状況のタブに並んだ依頼が出るため。
 * 依頼の数に上限は置かない。修正が続いているときは、入力欄の上に、やり直せることを静かに添える(`revisionStreakNotice`)。
 *
 * @param itemId 依頼を出すタスクの ID。
 * @param runs タスクの実行。新しい順。修正が続いているかを決めるのに使う。
 * @param queued 実行を始めていない依頼が並んでいるか。並んでいれば、その依頼に内容を足す。
 * @param dialog 画面が持つダイアログの開閉(`useScreenDialog`)。
 * @param focusActions 状態の操作の、今ある最初のボタンへフォーカスを移す関数。依頼に成功して閉じたときに使う。
 *   ボタンの組が変わるので、開く前の要素へは戻さず、今ある操作へ移す。
 */
export function RequestChangesDialog({
  itemId,
  runs,
  queued,
  dialog,
  focusActions,
}: {
  itemId: string;
  runs: readonly Run[];
  queued: boolean;
  dialog: ReturnType<typeof useScreenDialog>;
  focusActions: () => void;
}) {
  const { open, setOpen, restoreFocusOr, discardFocusReturn } = dialog;
  const form = useChangeRequestForm(itemId, open, () => setOpen(false));
  const dialogProps = useFormDialogLifecycle({
    open,
    focusFirst: form.focusField,
    resetAfterClose: form.resetAfterClose,
    // 開く前の要素が消えていく間か、もうなければ、依頼に成功したときだけ、今ある操作へ移す。
    restoreFocus: () =>
      restoreFocusOr(form.takeRequested() ? focusActions : undefined),
    discardFocusReturn,
  });
  const streak = revisionStreakNotice(runs);

  return (
    <NoteFormDialog
      open={open}
      onOpenChange={setOpen}
      title="修正依頼・質問"
      description={queued ? QUEUED_DESCRIPTION : DESCRIPTION}
      dialogProps={dialogProps}
      form={form}
      field={{
        label: REQUEST_CONTENT_LABEL,
        placeholder: REQUEST_PLACEHOLDER,
        value: form.content,
        onChange: form.setContent,
        error: form.errors.fields.content,
      }}
      submit={{ label: "依頼する", pendingText: "依頼中", disabled: false }}
      formError={form.errors.form}
      onDiscard={() => {
        // 入力は、閉じる動きが終わってから空に戻る(onCloseAutoFocus)。
        form.discard();
        setOpen(false);
      }}
      notice={
        // 上限ではなく、静かな添え書き。知らせの帯と同じ控えめなトークンにする。
        streak === undefined ? undefined : (
          <div
            role="note"
            className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-note"
          >
            <InfoIcon
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-muted-foreground"
            />
            <p className="min-w-0 text-pretty">
              <WrappedText text={streak} />
            </p>
          </div>
        )
      }
    />
  );
}
