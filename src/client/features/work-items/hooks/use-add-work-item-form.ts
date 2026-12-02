import { useRouter } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { dismissToast, notifySuccess } from "@/client/components/toaster";
import { addWorkItem } from "@/client/features/work-items/api/work-items-api";
import {
  type AddFormValues,
  addedMessage,
  createEmptyForm,
} from "@/client/features/work-items/lib/add-form";
import {
  type DraftRead,
  parseDraft,
  resolveOnOpen,
  serializeDraft,
} from "@/client/features/work-items/lib/draft";
import {
  type ErrorField,
  firstErrorField,
  type FormErrors,
  NO_ERRORS,
  toFormErrors,
} from "@/client/features/work-items/lib/form-errors";
import { isWorkItemKind } from "@/client/features/work-items/lib/work-item-labels";

// 下書きを置く localStorage のキー。
const DRAFT_STORAGE_KEY = "work-item-draft";

// 保存がこの時間続いたら、保存中の表示を出す。
const PENDING_DELAY_MS = 300;

const FAILURE_MESSAGES = {
  network: "サーバーに接続できませんでした。もう一度お試しください。",
  server: "サーバーでエラーが起きました。もう一度お試しください。",
} as const;

function readDraft(): DraftRead {
  try {
    const values = parseDraft(localStorage.getItem(DRAFT_STORAGE_KEY));
    return values === undefined ? { kind: "none" } : { kind: "draft", values };
  } catch {
    return { kind: "unavailable" };
  }
}

/** 保存できたか。できなかったときは false。 */
function writeDraft(values: AddFormValues): boolean {
  try {
    const saved = serializeDraft(values);
    if (saved === null) localStorage.removeItem(DRAFT_STORAGE_KEY);
    else localStorage.setItem(DRAFT_STORAGE_KEY, saved);
    return true;
  } catch {
    // プライベートモードや容量の上限で、保存できないことがある。入力は画面に残っているので、失敗を返すだけにする。
    return false;
  }
}

/** 追加に成功したことの知らせ。`id` は追加した項目の ID で、同じタイトルが続いても別の知らせにする。 */
export type AddedNotice = { readonly id: string; readonly title: string };

/** フォーカスを移す先の要素。ダイアログの部品が、描画のたびに ref で登録する。 */
export type FormElements = {
  title: HTMLInputElement | null;
  kind: HTMLDivElement | null;
  description: HTMLTextAreaElement | null;
};

function focusInput(input: HTMLInputElement | HTMLTextAreaElement | null) {
  if (input === null) return;
  input.focus();
  // 文字の末尾にカーソルを置く。
  const end = input.value.length;
  input.setSelectionRange(end, end);
}

function focusField(field: ErrorField, elements: FormElements) {
  switch (field) {
    case "title":
      focusInput(elements.title);
      return;
    case "kind":
      elements.kind
        ?.querySelector<HTMLElement>('[role="radio"][data-state="checked"]')
        ?.focus();
      return;
    case "description":
      focusInput(elements.description);
      return;
  }
}

/**
 * 作業項目を追加するダイアログの入力、エラー、保存を扱う。
 *
 * 入力は、変わるたびに下書きとして localStorage に保存する。保存に成功したら、空に戻して下書きも消す。
 * 「破棄」は、下書きをすぐ消し、入力を空に戻すのはダイアログが閉じる動きを終えた後にする。
 * 「続けて追加」でない保存の成功も同じで、閉じる動きを終えてから、一覧を読み直し、追加したことをトーストで知らせる。
 * 読み直しを閉じる動きの後にするのは、新しい行が入る動きを、ダイアログが消えてから見せるため。
 * トーストも閉じた後に出すのは、閉じる動きの間は、後ろの画面が読み上げから外れていて、届かないため。
 *
 * @param open ダイアログが開いているか。開いたときに、下書きを読み戻す。
 * @param close ダイアログを閉じる関数。「続けて追加」でない保存に成功したときに呼ぶ。
 * @returns 入力とエラー、それらを変える関数、フォーカスを移す先の要素を登録する `elements`。
 *   `saving` は保存の途中か。`pending` は保存が少し続いたか(速い保存で表示がちらつかないように、遅らせて true にする)。
 *   `save` は、引数が `true` なら開いたまま入力を空に戻し、`false` なら閉じる。
 *   `discard` は下書きを捨てる。閉じる動きが終わったら、`resetAfterClose` を呼ぶこと。
 */
export function useAddWorkItemForm(open: boolean, close: () => void) {
  const router = useRouter();
  const [values, setValues] = useState<AddFormValues>(() => {
    const read = readDraft();
    return read.kind === "draft" ? read.values : createEmptyForm();
  });
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  const [notice, setNotice] = useState<AddedNotice | undefined>(undefined);
  // 失敗した保存の回数。同じ文のエラーが続いても、読み上げで知らせ直すために使う。
  const [failures, setFailures] = useState(0);
  // 保存の途中か。二重の保存を同じ描画の中で止めるには、状態でなく ref で見る必要がある。
  const savingRef = useRef(false);
  // 描画に使う、保存の途中か。
  const [saving, setSaving] = useState(false);
  // 保存が一定の時間続いたか。速い保存で、保存中の表示が一瞬だけ出るのを防ぐ。
  const [pending, setPending] = useState(false);
  // 「破棄」の後、閉じる動きが終わるまで入力を残すための印。動きの途中で空にすると、入力が消えるちらつきになる。
  const discarding = useRef(false);
  // 閉じる動きが終わってから実行する処理。「続けて追加」でない保存の成功で、一覧の読み直しとトーストを入れる。
  const afterClose = useRef<(() => void) | undefined>(undefined);
  // 保存の結果が届いた時点で、開いているか。保存の途中に閉じられたかを、古い描画の値でなく最新で見る。
  const openRef = useRef(open);
  // 閉じる動きが終わっているか。閉じる動きの途中に届いた結果で、見えている入力を空にしないための印。
  const closeSettled = useRef(!open);
  // 最後に出した、追加を知らせるトースト。
  const addedToast = useRef<string | number | undefined>(undefined);
  useLayoutEffect(() => {
    openRef.current = open;
    if (!open) return;
    closeSettled.current = false;
    // 開いている間は、後ろの画面と同じく読み上げから外れ、狭い幅では保存のボタンを覆うので、消す。
    if (addedToast.current !== undefined) dismissToast(addedToast.current);
    addedToast.current = undefined;
  }, [open]);
  const elements = useRef<FormElements>({
    title: null,
    kind: null,
    description: null,
  });
  // 描画の後で移すフォーカス。保存の結果は、状態を更新して再描画されるまで画面に反映されない。
  // 成功では入力が空になる前、失敗ではエラーの属性(aria-invalid など)が付く前に移すと、
  // カーソルの位置と読み上げが古い状態のままになる。
  const pendingFocus = useRef<ErrorField | undefined>(undefined);

  // 保存に失敗したままだと、読み直しても今の入力を反映していない。開くときの判断で読めないものとして扱う。
  const writeFailed = useRef(false);
  useEffect(() => {
    // 破棄した後は、下書きを消してある。残っている古い入力を書き戻さない。
    if (discarding.current) return;
    writeFailed.current = !writeDraft(values);
  }, [values]);

  useEffect(() => {
    if (!saving) {
      setPending(false);
      return;
    }
    const timer = setTimeout(() => setPending(true), PENDING_DELAY_MS);
    return () => clearTimeout(timer);
  }, [saving]);

  // 入力、エラー、知らせを空に戻す。破棄の印も下ろすので、これ以降の入力は下書きに書かれる。
  // 閉じる動きが終わった後なので、待たせていた処理もここで実行する。
  const resetInputs = () => {
    discarding.current = false;
    const run = afterClose.current;
    afterClose.current = undefined;
    run?.();
    setValues(createEmptyForm());
    setErrors(NO_ERRORS);
    setNotice(undefined);
  };

  useLayoutEffect(() => {
    const field = pendingFocus.current;
    if (field === undefined) return;
    pendingFocus.current = undefined;
    focusField(field, elements.current);
  });

  // 閉じる動きが終わる前に開き直されたときは、破棄を済ませる。
  // 古い入力が一瞬でも描かれないよう、描画の前(レイアウトの段階)で空に戻す。
  useLayoutEffect(() => {
    if (open && discarding.current) resetInputs();
  }, [open]);

  // 開いたときに、別のタブでの下書きの変化も取り込む。
  useEffect(() => {
    if (!open) return;
    const read: DraftRead = writeFailed.current
      ? { kind: "unavailable" }
      : readDraft();
    setValues((current) => resolveOnOpen(read, current));
  }, [open]);

  // 閉じる動きが終わった後に呼ぶ。閉じた後に届いた結果は、開き直したときに見える。
  // 破棄していたときは、入力もここで空に戻す。
  const resetAfterClose = () => {
    closeSettled.current = true;
    if (discarding.current) {
      resetInputs();
      return;
    }
    setErrors(NO_ERRORS);
    setNotice(undefined);
  };

  // 下書きをすぐ消す。閉じる動きの途中で再読み込みされても、復元されないようにする。
  // 入力は、閉じる動きが終わるまで残す。
  const markDiscarding = () => {
    discarding.current = true;
    writeFailed.current = !writeDraft(createEmptyForm());
  };

  // 保存の途中は何もしない。
  const discard = () => {
    if (savingRef.current) return;
    markDiscarding();
  };

  const requestFocus = (field: ErrorField) => {
    pendingFocus.current = field;
  };

  const change = (next: Partial<AddFormValues>) => {
    setValues((current) => ({ ...current, ...next }));
    setNotice(undefined);
  };

  // continuous は、保存を始めたときの切り替えの状態。保存の途中で切り替えても、この保存には効かない。
  const save = async (continuous: boolean) => {
    // 保存の途中は、次の保存を受け付けない。状態は描画まで反映されないので、ref で見る。
    // 追加して閉じる動きの間も、入力が残っているので受け付けない。同じ項目が二重に入るため。
    if (savingRef.current || discarding.current) return;
    savingRef.current = true;
    setSaving(true);
    const submitted = values;
    try {
      const result = await addWorkItem(submitted);
      if (result.ok) {
        const title = submitted.title.trim();
        if (!continuous) {
          // 入力は、閉じる動きが終わるまで残す。空に戻すと、中身が消えるちらつきになる。
          // 追加したことは、一覧の新しい行の動きと、トーストで伝える。
          // 読み直しは閉じた後にする。ダイアログの後ろで行が入る動きは、見えないため。
          const message = addedMessage(title);
          const { id } = result;
          afterClose.current = () => {
            // 読み直しに失敗しても、追加はできている。知らせる。
            void router
              .invalidate()
              .catch(() => undefined)
              .then(() => {
                // 読み直しの間に開き直されていたら、出さない。開いている間は、後ろの画面が読み上げから外れていて、届かないため。
                if (openRef.current) return;
                addedToast.current = notifySuccess(message, {
                  label: "開く",
                  onClick: () =>
                    void router.navigate({
                      to: "/items/$id",
                      params: { id },
                    }),
                });
              });
          };
          markDiscarding();
          // 保存の途中に閉じられていて、その動きがもう終わっていたら、待つ相手がない。すぐ空に戻して伝える。
          // 動きの途中なら、ここでは何もしない。印を残しておけば、動きの終わり(resetAfterClose)で実行される。
          if (openRef.current) close();
          else if (closeSettled.current) resetInputs();
          return;
        }
        // 後ろの一覧に、追加した行が入ってから知らせる。
        // 読み直しに失敗しても、追加はできている。入力を空に戻して知らせる。
        await router.invalidate().catch(() => undefined);
        // 空に戻すと、下書きも消える(writeDraft が空の入力を消す)。
        setValues(createEmptyForm());
        setErrors(NO_ERRORS);
        setNotice({ id: result.id, title });
        requestFocus("title");
        return;
      }
      // 前のエラーは、結果が出てから一度に置き換える。先に消すと、文が消えて現れるちらつきになる。
      const next =
        result.reason === "invalid"
          ? toFormErrors(result.errors)
          : { ...NO_ERRORS, form: FAILURE_MESSAGES[result.reason] };
      setErrors(next);
      setNotice(undefined);
      setFailures((count) => count + 1);
      const field = firstErrorField(next);
      if (field !== undefined) requestFocus(field);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return {
    values,
    errors,
    notice,
    failures,
    saving,
    pending,
    elements: elements.current,
    setTitle: (title: string) => change({ title }),
    setKind: (kind: string) => {
      if (isWorkItemKind(kind)) change({ kind });
    },
    setDescription: (description: string) => change({ description }),
    focusTitle: () => focusField("title", elements.current),
    save,
    discard,
    resetAfterClose,
  };
}
