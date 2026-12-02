import { useEffect, useLayoutEffect, useRef } from "react";
import { useDescriptionTabs } from "@/client/features/work-items/hooks/use-description-tabs";
import type { FormElements } from "@/client/features/work-items/hooks/use-form-elements";
import {
  firstErrorField,
  type FormErrors,
} from "@/client/features/work-items/lib/form-errors";

/**
 * 作業項目の入力のダイアログで、開閉に合わせて欄を扱う。追加と編集のダイアログが使う。
 *
 * 開いたら、タイトルへフォーカスを移し、説明は「書く」から始める。閉じる動きの途中に開き直したときも同じにする。
 * 閉じる動きが終わったら、フォームを戻し、フォーカスを戻す。
 * 保存に失敗して説明にエラーがあるときは、「書く」へ戻す。
 *
 * @param open ダイアログが開いているか。
 * @param form ダイアログのフォーム。`failures` が増えるたびに、説明のエラーを見る。
 *   `resetAfterClose` は、閉じる動きが終わったときに呼ぶ。
 * @param restoreFocus 閉じる動きが終わったときに、フォーカスを戻す関数。
 * @param onRestart ダイアログに固有の状態を、開いたときの状態に戻す関数。
 *   閉じる動きが終わったときと、その途中に開き直したときに呼ぶ。
 * @returns 説明の欄のタブ `tabs` と、`WorkItemFormDialog` にそのまま渡す `dialogProps`。
 */
export function useFormDialogLifecycle({
  open,
  form,
  restoreFocus,
  onRestart,
}: {
  open: boolean;
  form: {
    elements: FormElements;
    errors: FormErrors;
    failures: number;
    focusTitle: () => void;
    resetAfterClose: () => void;
  };
  restoreFocus: () => void;
  onRestart?: () => void;
}) {
  const tabs = useDescriptionTabs(() => form.elements.description);
  // 中身が描かれているか。閉じる動きの途中も true のままで、外し終えたら false に戻す。
  const mounted = useRef(false);
  useEffect(() => {
    if (!open) return;
    // 閉じる動きの途中に開き直すと、Radix は中身を作り直さず、onOpenAutoFocus を呼ばない。代わりにタイトルへ移す。
    if (mounted.current) {
      form.focusTitle();
      tabs.setTab("write");
      onRestart?.();
    }
    mounted.current = true;
    // 開閉が変わったときだけ動かす。渡される関数は描画のたびに作り直されるので、依存に入れない。
  }, [open]);

  // 保存に失敗して説明にエラーがあるときは、「書く」へ戻す。プレビュー中は入力欄が隠れていて、エラーの赤い枠も見えない。
  // フォーカスの移動は form 側が先に試すが、隠れた入力欄は受けない(inert)。戻して inert が外れた描画の後に、ここで移す。
  useLayoutEffect(() => {
    if (form.errors.fields.description === undefined) return;
    tabs.returnToWrite(firstErrorField(form.errors) === "description");
    // 保存の失敗ごとに一度だけ動かす。
  }, [form.failures]);

  return {
    tabs,
    dialogProps: {
      onOpenAutoFocus: (event: Event) => {
        event.preventDefault();
        form.focusTitle();
      },
      onCloseAutoFocus: (event: Event) => {
        // Radix は DialogTrigger へ戻そうとするが、このダイアログには無い。戻す先へ自分で移す。
        event.preventDefault();
        // 閉じる動きが終わってから消す。動きの途中で消すと、文が消えるちらつきになる。
        // 破棄した入力も、ここで戻る。
        form.resetAfterClose();
        // 開き直したときは、「書く」から始める。閉じる動きの途中で替えると、中身が入れ替わって見える。
        tabs.setTab("write");
        onRestart?.();
        restoreFocus();
      },
      onExitComplete: () => {
        mounted.current = false;
      },
    },
  };
}
