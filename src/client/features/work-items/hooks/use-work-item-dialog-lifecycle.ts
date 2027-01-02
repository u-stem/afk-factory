import { useLayoutEffect } from "react";

import { useDescriptionTabs } from "@/client/features/work-items/hooks/use-description-tabs";
import type { FormElements } from "@/client/features/work-items/hooks/use-form-elements";
import {
  firstErrorField,
  type FormErrors,
} from "@/client/features/work-items/lib/form-errors";
import { useFormDialogLifecycle } from "@/client/hooks/use-form-dialog-lifecycle";

/**
 * タスクの入力のフォームの、説明のタブを持つ。ダイアログと、入力だけの画面が使う。
 *
 * 保存に失敗して説明にエラーがあるときは、「書く」へ戻す。
 *
 * @param form 入力のフォーム。`failures` が増えるたびに、説明のエラーを見る。
 * @returns 説明の欄のタブ。
 */
export function useWorkItemFormTabs(form: {
  elements: FormElements;
  errors: FormErrors;
  failures: number;
}) {
  const tabs = useDescriptionTabs(() => form.elements.description);

  // 保存に失敗して説明にエラーがあるときは、「書く」へ戻す。プレビュー中は入力欄が隠れていて、エラーの赤い枠も見えない。
  // フォーカスの移動は form 側が先に試すが、隠れた入力欄は受けない(inert)。戻して inert が外れた描画の後に、ここで移す。
  useLayoutEffect(() => {
    if (form.errors.fields.description === undefined) return;
    tabs.returnToWrite(firstErrorField(form.errors) === "description");
    // 保存の失敗ごとに一度だけ動かす。
  }, [form.failures]);

  return tabs;
}

/**
 * タスクの入力のダイアログで、開閉に合わせて欄を扱う。追加と編集のダイアログが使う。
 *
 * 開閉とフォーカスは `useFormDialogLifecycle` に任せ、説明のタブを足す。
 * 閉じる動きが終わったときと、その途中に開き直したときに、説明を「書く」へ戻す。
 *
 * @param open ダイアログが開いているか。
 * @param form ダイアログのフォーム。`failures` が増えるたびに、説明のエラーを見る。
 *   `resetAfterClose` は、閉じる動きが終わったときに呼ぶ。
 * @param restoreFocus 閉じる動きが終わったときに、フォーカスを戻す関数。画面を移ったせいで閉じたときは呼ばない。
 * @param discardFocusReturn 画面を移ったせいで閉じ終えたときに、`restoreFocus` の代わりに呼ぶ関数。
 * @param onRestart ダイアログに固有の状態を、開いたときの状態に戻す関数。
 *   閉じる動きが終わったときと、その途中に開き直したときに呼ぶ。開き直したときは、描画の前に呼ぶ。
 * @returns 説明の欄のタブ `tabs` と、`FormDialog` にそのまま渡す `dialogProps`。
 */
export function useWorkItemDialogLifecycle({
  open,
  form,
  restoreFocus,
  discardFocusReturn,
  onRestart,
}: {
  open: boolean;
  form: {
    elements: FormElements;
    errors: FormErrors;
    failures: number;
    focusTitle: (options: FocusOptions) => void;
    resetAfterClose: () => void;
  };
  restoreFocus: () => void;
  discardFocusReturn: () => void;
  onRestart?: () => void;
}) {
  const tabs = useWorkItemFormTabs(form);
  const dialogProps = useFormDialogLifecycle({
    open,
    focusFirst: (options) => form.focusTitle(options),
    resetAfterClose: () => form.resetAfterClose(),
    restoreFocus,
    discardFocusReturn,
    // 閉じ終えてから「書く」へ戻す。閉じる動きの途中で替えると、中身が入れ替わって見える。
    onRestart: () => {
      tabs.setTab("write");
      onRestart?.();
    },
  });

  return { tabs, dialogProps };
}
