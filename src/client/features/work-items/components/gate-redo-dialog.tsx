import { useLayoutEffect, useRef, useState } from "react";

import { WrappedText } from "@/client/components/wrapped-text";
import { redoGateDocument } from "@/client/features/work-items/api/work-items-api";
import { NoteFormDialog } from "@/client/features/work-items/components/note-form-dialog";
import { useGateRedoForm } from "@/client/features/work-items/hooks/use-gate-redo-form";
import { redoFailureErrors } from "@/client/features/work-items/lib/gate-redo-form";
import type { RedoTarget } from "@/client/features/work-items/lib/gate-review";
import {
  noteAfterAnswers,
  type SaidAnswer,
} from "@/client/features/work-items/lib/question-answers";
import { useFormDialogLifecycle } from "@/client/hooks/use-form-dialog-lifecycle";
import type { useScreenDialog } from "@/client/hooks/use-shared-dialog";
import { focusMainHeading } from "@/client/lib/main-content";
import {
  GATE_DOCUMENT_TEXTS,
  GATE_REDO_ANSWERS_LABEL,
  GATE_REDO_NOTE_LABEL,
  GATE_REDO_OPTIONAL_NOTE_LABEL,
  GATE_REDO_PENDING_TEXT,
  GATE_REDO_SUBMIT_LABEL,
  REDO_FROM_REQUIREMENTS_TEXTS,
} from "@/shared/gate-document-text";

// 注文と一緒に伝える答え。人が前の画面で選んだものなので、ここでは変えられない。
function GivenAnswers({ answers }: { answers: readonly SaidAnswer[] }) {
  return (
    <div>
      <p className="text-sm font-medium">{GATE_REDO_ANSWERS_LABEL}</p>
      <dl className="mt-2 divide-y rounded-lg border bg-muted/40 px-3">
        {answers.map(({ question, answer }, index) => (
          <div key={`${index}-${question}`} className="py-2">
            <dt className="text-xs/5 text-pretty text-muted-foreground">
              <WrappedText text={question} />
            </dt>
            <dd className="text-sm/6 wrap-anywhere">{answer}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

// ダイアログの説明。設計の確認から要件をやり直すときは、設計も書き直すことを伝える。
function descriptionOf(target: RedoTarget | undefined): string {
  if (target === undefined) return GATE_DOCUMENT_TEXTS.design.redoDescription;
  if (target.gate === target.document) {
    return GATE_DOCUMENT_TEXTS[target.document].redoDescription;
  }
  return target.combined === true
    ? REDO_FROM_REQUIREMENTS_TEXTS.combinedDescription
    : REDO_FROM_REQUIREMENTS_TEXTS.description;
}

/** 入力欄の見本。直してほしい点の例を挙げる。 */
const NOTE_PLACEHOLDER = "例: 既存の API の形は変えず、画面の側だけで直す";

/**
 * 要件か設計のやり直しのダイアログ。「要件の確認」「設計の確認」の節の「要件をやり直す」「設計をやり直す」「要件からやり直す」から開く。
 *
 * 形と動きは、修正依頼のダイアログと同じにする。注文は、一緒に伝える答えがなければ必須で、書くまで送る操作は押せない。
 * 注文は、人が文書を読んで書く、直してほしい点である。送るのは、開いたときに画面が見せていた文書の指紋である。
 * 文書が替わっていれば、サーバーが断る。画面を読み直して、確かめ直してもらう。
 * 設計の確認から要件をやり直すときは、題は要件のやり直しのままで、説明が、設計も書き直すことを伝える。
 * 要件と設計の門をまとめた確認からは、説明が、要件の後で止まらないことを伝える。
 * 頼むのに成功したら、画面の読み直しを待ってから閉じる。成功はトーストで知らせない。
 * 閉じると、「要件の確認」「設計の確認」の節が消え、回の一覧に、書き直す新しい回が出ているため。
 * 開いたボタンは節ごと消えるので、成功して閉じたときは、開く前の要素へは戻さず、本文の見出しへフォーカスを移す。
 *
 * @param itemId タスクの ID。
 * @param answers 画面で選んだ、今の文書に入っていない答え(`answersOutsideDesign`)。欄の上に見せ、注文の前に添えて送る。あれば、注文は書かなくてもよい。
 * @param target やり直しの対象(`redoTargetOf`、`requirementsRedoTargetOf`)。頼めないときは undefined。
 * @param dialog 画面が持つダイアログの開閉(`useScreenDialog`)。
 */
export function GateRedoDialog({
  itemId,
  target: shown,
  answers,
  dialog,
}: {
  itemId: string;
  answers: readonly SaidAnswer[];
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
          noteAfterAnswers(answers, note),
        )),
    asksBlank: answers.length > 0,
    errorsOf: (failure) =>
      redoFailureErrors(
        target ?? { document: "design", gate: "design" },
        failure,
        answers.length > 0,
      ),
    open,
    close: () => setOpen(false),
  });
  // 注文は、書いた相手の文書のものである。前に開いた後で、確認する文書が替わっていたら、持ち越さない。
  // 空にするのは、次に開くときである。閉じる動きの間に消すと、注文が消えるちらつきになる。
  const { setNote } = form;
  const askedAbout = useRef<RedoTarget["document"] | undefined>(undefined);
  useLayoutEffect(() => {
    if (!open || target === undefined) return;
    if (askedAbout.current !== target.document) setNote("");
    askedAbout.current = target.document;
    // 開いたときだけ動かす。
  }, [open]);
  const dialogProps = useFormDialogLifecycle({
    open,
    focusFirst: form.focusField,
    resetAfterClose: form.resetAfterClose,
    // 開く前の要素が消えていく間か、もうなければ、本文の見出しへ移す。頼んだボタンは、節と一緒に消えるため。
    restoreFocus: () =>
      restoreFocusOr(form.takeRedone() ? focusMainHeading : undefined),
    discardFocusReturn,
  });
  const blank = form.blank && answers.length === 0;
  return (
    <NoteFormDialog
      open={open}
      onOpenChange={setOpen}
      // 閉じる動きの間も、題が変わらないよう、開いたときの文書の言葉を使う。
      title={GATE_DOCUMENT_TEXTS[target?.document ?? "design"].redoLabel}
      description={descriptionOf(target)}
      dialogProps={dialogProps}
      form={{ ...form, blank }}
      notice={
        answers.length > 0 ? <GivenAnswers answers={answers} /> : undefined
      }
      field={{
        label:
          answers.length > 0
            ? GATE_REDO_OPTIONAL_NOTE_LABEL
            : GATE_REDO_NOTE_LABEL,
        placeholder: NOTE_PLACEHOLDER,
        value: form.note,
        onChange: form.setNote,
        error: form.errors.fields.note,
      }}
      submit={{
        label: GATE_REDO_SUBMIT_LABEL,
        pendingText: GATE_REDO_PENDING_TEXT,
        disabled: blank || target === undefined,
      }}
      formError={form.errors.form}
    />
  );
}
