import { useLayoutEffect, useState } from "react";

import { redoGateDocument } from "@/client/features/work-items/api/work-items-api";
import { NoteFormDialog } from "@/client/features/work-items/components/note-form-dialog";
import { useGateRedoForm } from "@/client/features/work-items/hooks/use-gate-redo-form";
import { redoFailureErrors } from "@/client/features/work-items/lib/gate-redo-form";
import type { RedoTarget } from "@/client/features/work-items/lib/gate-review";
import { useFormDialogLifecycle } from "@/client/hooks/use-form-dialog-lifecycle";
import type { useScreenDialog } from "@/client/hooks/use-shared-dialog";
import { focusMainHeading } from "@/client/lib/main-content";
import {
  GATE_DOCUMENT_TEXTS,
  GATE_REDO_NOTE_LABEL,
  GATE_REDO_PENDING_TEXT,
  GATE_REDO_SUBMIT_LABEL,
  REDO_FROM_REQUIREMENTS_TEXTS,
} from "@/shared/gate-document-text";

/** 入力欄の見本。直してほしい点の例を挙げる。 */
const NOTE_PLACEHOLDER = "例: 既存の API の形は変えず、画面の側だけで直す";

/**
 * 要件か設計のやり直しのダイアログ。「要件の確認」「設計の確認」の節の「要件をやり直す」「設計をやり直す」「要件からやり直す」から開く。
 *
 * 形と動きは、修正依頼のダイアログと同じにする。注文は必須で、書くまで送る操作は押せない。
 * 注文は、人が文書を読んで書く、直してほしい点である。送るのは、開いたときに画面が見せていた文書の指紋である。
 * 文書が替わっていれば、サーバーが断る。画面を読み直して、確かめ直してもらう。
 * 設計の確認から要件をやり直すときは、題は要件のやり直しのままで、説明が、設計も書き直すことを伝える。
 * 要件と設計の門をまとめた確認からは、説明が、要件の後で止まらないことを伝える。
 * 頼むのに成功したら、画面の読み直しを待ってから閉じる。成功はトーストで知らせない。
 * 閉じると、「要件の確認」「設計の確認」の節が消え、回の一覧に、書き直す新しい回が出ているため。
 * 開いたボタンは節ごと消えるので、成功して閉じたときは、開く前の要素へは戻さず、本文の見出しへフォーカスを移す。
 *
 * @param itemId タスクの ID。
 * @param seed 開いたときに、注文の欄に入れておく文。画面で選んだ、勧めと違う答えである。省くと、空のまま開く。
 * @param target やり直しの対象(`redoTargetOf`、`requirementsRedoTargetOf`)。頼めないときは undefined。
 * @param dialog 画面が持つダイアログの開閉(`useScreenDialog`)。
 */
export function GateRedoDialog({
  itemId,
  target: shown,
  seed = "",
  dialog,
}: {
  itemId: string;
  seed?: string;
  target: RedoTarget | undefined;
  dialog: ReturnType<typeof useScreenDialog>;
}) {
  const { open, setOpen, restoreFocusOr, discardFocusReturn } = dialog;
  // 開いたときに画面が見せていた対象。開いている間と、閉じる動きの間は、読み直しで対象が替わっても、動かさない。
  const [target, setTarget] = useState<RedoTarget | undefined>(undefined);
  useLayoutEffect(() => {
    if (open || shown === undefined) return;
    setTarget((current) =>
      current?.document === shown.document &&
      current.gate === shown.gate &&
      current.runId === shown.runId &&
      current.digest === shown.digest &&
      current.combined === shown.combined
        ? current
        : shown,
    );
  }, [
    open,
    shown?.document,
    shown?.gate,
    shown?.runId,
    shown?.digest,
    shown?.combined,
  ]);
  const form = useGateRedoForm({
    ask:
      target &&
      ((note) =>
        redoGateDocument(
          target.document,
          itemId,
          target.runId,
          target.digest,
          note,
        )),
    errorsOf: (failure) =>
      redoFailureErrors(
        target ?? { document: "design", gate: "design" },
        failure,
      ),
    seed,
    open,
    close: () => setOpen(false),
  });
  const dialogProps = useFormDialogLifecycle({
    open,
    focusFirst: form.focusField,
    resetAfterClose: form.resetAfterClose,
    // 開く前の要素が消えていく間か、もうなければ、本文の見出しへ移す。頼んだボタンは、節と一緒に消えるため。
    restoreFocus: () =>
      restoreFocusOr(form.takeRedone() ? focusMainHeading : undefined),
    discardFocusReturn,
  });
  // 閉じる動きの間も、題が変わらないよう、開いたときの文書の言葉を使う。
  const texts = GATE_DOCUMENT_TEXTS[target?.document ?? "design"];
  const fromRequirements =
    target !== undefined && target.gate !== target.document;

  return (
    <NoteFormDialog
      open={open}
      onOpenChange={setOpen}
      title={texts.redoLabel}
      description={
        fromRequirements
          ? target.combined === true
            ? REDO_FROM_REQUIREMENTS_TEXTS.combinedDescription
            : REDO_FROM_REQUIREMENTS_TEXTS.description
          : texts.redoDescription
      }
      dialogProps={dialogProps}
      form={form}
      field={{
        label: GATE_REDO_NOTE_LABEL,
        placeholder: NOTE_PLACEHOLDER,
        value: form.note,
        onChange: form.setNote,
        error: form.errors.fields.note,
      }}
      submit={{
        label: GATE_REDO_SUBMIT_LABEL,
        pendingText: GATE_REDO_PENDING_TEXT,
        disabled: form.blank || target === undefined,
      }}
      formError={form.errors.form}
    />
  );
}
