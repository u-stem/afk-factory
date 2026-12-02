import { useRouter } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  type WorkItemDetail,
  updateWorkItem,
} from "@/client/features/work-items/api/work-items-api";
import type { DraftRead } from "@/client/features/work-items/lib/draft";
import {
  readStoredDraft,
  writeStoredDraft,
} from "@/client/features/work-items/hooks/form-draft-storage";
import {
  changedFields,
  type EditFormValues,
  editDraftKey,
  parseEditDraft,
  serializeEditDraft,
} from "@/client/features/work-items/lib/edit-form";
import {
  type ErrorField,
  firstErrorField,
  type FormErrors,
  NO_ERRORS,
  saveFailureMessage,
  toFormErrors,
} from "@/client/features/work-items/lib/form-errors";
import { useFormElements } from "@/client/features/work-items/hooks/use-form-elements";
import { usePendingDelay } from "@/client/features/work-items/hooks/use-pending-delay";
import { isWorkItemKind } from "@/client/features/work-items/lib/work-item-labels";

function savedValues(item: WorkItemDetail): EditFormValues {
  return {
    title: item.title,
    kind: item.kind,
    description: item.description,
  };
}

function readEditDraft(item: WorkItemDetail): DraftRead {
  return readStoredDraft(editDraftKey(item.id), (saved) =>
    parseEditDraft(saved, item.kind),
  );
}

/** 保存できたか。できなかったときは false。`draft` が null なら、下書きを消す。 */
function writeEditDraft(id: string, draft: string | null): boolean {
  return writeStoredDraft(editDraftKey(id), draft);
}

/**
 * 作業項目を編集するダイアログの入力、エラー、保存を扱う。
 *
 * 入力が保存した値と違うあいだは、変わるたびに下書きとして localStorage に保存する。下書きは項目ごとに分ける。
 * 開いたときに下書きがあれば戻し、なければ保存した値から始める。
 * 「破棄」と保存の成功は、下書きをすぐ消し、入力を保存した値に戻すのはダイアログが閉じる動きを終えた後にする。
 * 保存に成功したら、画面の読み直しを待ってから閉じる。閉じた時点で、後ろの画面に新しい値が出ているようにするため。
 *
 * @param item 編集する作業項目。読み直すと新しい値に替わる。
 * @param open ダイアログが開いているか。開いたときに、下書きを読み戻す。
 * @param close ダイアログを閉じる関数。保存に成功したときと、変えた項目がない保存で呼ぶ。
 * @returns 入力とエラー、それらを変える関数、フォーカスを移す先の要素を登録する `elements`。
 *   `changed` は、入力が保存した値と違うか(「破棄」を出すか)。
 *   `saving` は保存の途中か。`pending` は保存が少し続いたか(速い保存で表示がちらつかないように、遅らせて true にする)。
 *   保存に成功して閉じるときは、閉じる動きが終わるまで、どちらも変えない。
 *   `discard` は下書きを捨てる。閉じる動きが終わったら、`resetAfterClose` を呼ぶこと。
 */
export function useEditWorkItemForm(
  item: WorkItemDetail,
  open: boolean,
  close: () => void,
) {
  const router = useRouter();
  const [values, setValues] = useState<EditFormValues>(() => {
    const read = readEditDraft(item);
    return read.kind === "draft" ? read.values : savedValues(item);
  });
  // 比べる相手の、保存した値。開いたときと、閉じ終えたときにだけ取り直す。
  // 保存の後の読み直しで、閉じる動きの途中に「破棄」が出入りしないようにするため。
  const [baseline, setBaseline] = useState<EditFormValues>(() =>
    savedValues(item),
  );
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  // 失敗した保存の回数。同じ文のエラーが続いても、読み上げで知らせ直すために使う。
  const [failures, setFailures] = useState(0);
  // 保存の途中か。二重の保存を同じ描画の中で止めるには、状態でなく ref で見る必要がある。
  const savingRef = useRef(false);
  // 描画に使う、保存の途中か。
  const [saving, setSaving] = useState(false);
  // 保存に成功して、閉じる動きが終わるのを待っているか。そのあいだは、保存中の表示を変えない。
  // 閉じ始めに「破棄」の薄い色が戻ったり、回る印が文字に戻ったりするのは、ちらつきになるため。
  const [settling, setSettling] = useState(false);
  // 保存が一定の時間続いたか。速い保存で、保存中の表示が一瞬だけ出るのを防ぐ。
  const pending = usePendingDelay(saving, settling);
  // 「破棄」か保存の成功の後、閉じる動きが終わるまで入力を残すための印。動きの途中で戻すと、入力が替わるちらつきになる。
  const discarding = useRef(false);
  // 保存の結果が届いた時点で、開いているか。保存の途中に閉じられたかを、古い描画の値でなく最新で見る。
  const openRef = useRef(open);
  // 閉じる動きが終わっているか。閉じる動きの途中に届いた結果で、見えている入力を戻さないための印。
  const closeSettled = useRef(!open);
  const { elements, focusField } = useFormElements();
  // 描画の後で移すフォーカス。保存の結果は、状態を更新して再描画されるまで画面に反映されない。
  // エラーの属性(aria-invalid など)が付く前に移すと、読み上げが古い状態のままになる。
  const pendingFocus = useRef<ErrorField | undefined>(undefined);

  // 保存に失敗したままだと、読み直しても今の入力を反映していない。開くときの判断で読めないものとして扱う。
  const writeFailed = useRef(false);
  useEffect(() => {
    // 破棄と保存の成功の後は、下書きを消してある。残っている古い入力を書き戻さない。
    if (discarding.current) return;
    writeFailed.current = !writeEditDraft(
      item.id,
      serializeEditDraft(values, baseline),
    );
    // 入力が変わったときだけ書く。比べる相手は、入力と同じ描画で取り直す。
  }, [values]);

  // 入力とエラーを、保存した値から始め直す。破棄の印も下ろすので、これ以降の入力は下書きに書かれる。
  const resetInputs = (saved: EditFormValues) => {
    discarding.current = false;
    // 保存に成功して閉じたときに残しておいた、保存中の状態も下ろす。
    savingRef.current = false;
    setSaving(false);
    setSettling(false);
    setValues(saved);
    setBaseline(saved);
    setErrors(NO_ERRORS);
  };

  useLayoutEffect(() => {
    const field = pendingFocus.current;
    if (field === undefined) return;
    pendingFocus.current = undefined;
    focusField(field);
  });

  // 開いたときに、下書きと保存した値を読み直す。別のタブでの下書きの変化と、読み直した項目の値を取り込む。
  // 古い入力が一瞬でも描かれないよう、描画の前(レイアウトの段階)で済ませる。
  useLayoutEffect(() => {
    openRef.current = open;
    if (!open) return;
    closeSettled.current = false;
    const saved = savedValues(item);
    // 閉じる動きが終わる前に開き直されたときは、破棄を済ませる。
    if (discarding.current) resetInputs(saved);
    setBaseline((current) =>
      changedFields(current, saved) === undefined ? current : saved,
    );
    const read: DraftRead = writeFailed.current
      ? { kind: "unavailable" }
      : readEditDraft(item);
    if (read.kind === "unavailable") return;
    const next = read.kind === "draft" ? read.values : saved;
    setValues((current) =>
      changedFields(current, next) === undefined ? current : next,
    );
    // 保存した値と同じ下書きと、読めない下書きは、戻さずに消す。
    writeFailed.current = !writeEditDraft(
      item.id,
      serializeEditDraft(next, saved),
    );
    // 開閉が変わったときだけ動かす。
  }, [open]);

  // 最新の描画の項目。保存の結果を待つ処理は、待ち始めた描画の古い項目を持っているため、こちらを読む。
  // localStorage が使えないときは、開いたときに下書きを読めず、閉じている間の入力をそのまま出す。
  // 閉じ終えた後に保存が成功したとき、ここで古い値に戻すと、開き直したときに保存前の値が出るため。
  const latestItem = useRef(item);
  useLayoutEffect(() => {
    latestItem.current = item;
  });

  // 開いたまま項目が読み直されたとき、入力に手を付けていなければ、新しい値に揃える。
  // 保存の後の読み直しの途中に、閉じ終えて開き直すと、読み直す前の値で開くため。
  // 破棄と保存の成功の後は、閉じる動きが終わるまで入力を残すので、揃えない。
  useLayoutEffect(() => {
    if (!openRef.current || discarding.current) return;
    if (changedFields(values, baseline) !== undefined) return;
    const saved = savedValues(item);
    if (changedFields(baseline, saved) === undefined) return;
    setValues(saved);
    setBaseline(saved);
    // 項目が読み直されたときだけ動かす。
  }, [item]);

  // 閉じる動きが終わった後に呼ぶ。破棄していたときは、入力もここで保存した値に戻す。
  const resetAfterClose = () => {
    closeSettled.current = true;
    if (discarding.current) {
      resetInputs(savedValues(item));
      return;
    }
    setErrors(NO_ERRORS);
  };

  // 下書きをすぐ消す。閉じる動きの途中で再読み込みされても、復元されないようにする。
  // 入力は、閉じる動きが終わるまで残す。
  const markDiscarding = () => {
    discarding.current = true;
    writeFailed.current = !writeEditDraft(item.id, null);
  };

  // 保存の途中は何もしない。
  const discard = () => {
    if (savingRef.current) return;
    markDiscarding();
  };

  const change = (next: Partial<EditFormValues>) => {
    setValues((current) => ({ ...current, ...next }));
  };

  const save = async () => {
    // 保存の途中は、次の保存を受け付けない。状態は描画まで反映されないので、ref で見る。
    // 保存して閉じる動きの間も受け付けない。
    if (savingRef.current || discarding.current) return;
    const changes = changedFields(values, baseline);
    if (changes === undefined) {
      close();
      return;
    }
    savingRef.current = true;
    setSaving(true);
    // 保存に成功したか。そのときは、保存中の状態を閉じる動きの後(resetInputs)で下ろす。
    // 読み直しの間に閉じ終えて開き直され、次の保存が始まっていても、その状態を下ろさないため。
    let succeeded = false;
    try {
      const result = await updateWorkItem(item.id, changes);
      if (result.ok) {
        succeeded = true;
        // 読み直しの途中に部品が外れても、下書きは消えているようにする。
        markDiscarding();
        // 閉じた時点で、後ろの画面に新しい値が出ているよう、読み直しを待つ。
        // 読み直しに失敗しても、保存はできている。閉じる。
        await router.invalidate().catch(() => undefined);
        // 読み直しの間に閉じ終えていたら、入力はもう戻してある(resetAfterClose)。
        // そのあと開き直されていても、新しく開いた方は閉じない。
        if (!discarding.current) return;
        // 保存の途中に閉じられていて、その動きがもう終わっていたら、待つ相手がない。すぐ戻す。
        // 動きの途中なら、保存中の表示を止めるだけにする。印を残しておけば、動きの終わり(resetAfterClose)で戻る。
        if (openRef.current) {
          setSettling(true);
          close();
        } else if (closeSettled.current) {
          resetInputs(savedValues(latestItem.current));
        } else {
          setSettling(true);
        }
        return;
      }
      // 前のエラーは、結果が出てから一度に置き換える。先に消すと、文が消えて現れるちらつきになる。
      const next =
        result.reason === "invalid"
          ? toFormErrors(result.errors)
          : { ...NO_ERRORS, form: saveFailureMessage(result.reason) };
      setErrors(next);
      setFailures((count) => count + 1);
      const field = firstErrorField(next);
      if (field !== undefined) pendingFocus.current = field;
    } finally {
      if (!succeeded) {
        savingRef.current = false;
        setSaving(false);
      }
    }
  };

  return {
    values,
    errors,
    failures,
    changed: changedFields(values, baseline) !== undefined,
    saving,
    pending,
    elements,
    setTitle: (title: string) => change({ title }),
    setKind: (kind: string) => {
      if (isWorkItemKind(kind)) change({ kind });
    },
    setDescription: (description: string) => change({ description }),
    focusTitle: () => focusField("title"),
    save,
    discard,
    resetAfterClose,
  };
}
