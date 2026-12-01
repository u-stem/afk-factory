import { useRouter } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { addWorkItem } from "@/client/features/work-items/api/work-items-api";
import {
  type AddFormValues,
  createEmptyForm,
} from "@/client/features/work-items/hooks/add-form";
import {
  type DraftRead,
  parseDraft,
  resolveOnOpen,
  serializeDraft,
} from "@/client/features/work-items/hooks/draft";
import {
  type ErrorField,
  firstErrorField,
  type FormErrors,
  NO_ERRORS,
  toFormErrors,
} from "@/client/features/work-items/hooks/form-errors";
import { isWorkItemKind } from "@/client/features/work-items/hooks/work-item-labels";

// 下書きを置く localStorage のキー。
const DRAFT_STORAGE_KEY = "work-item-draft";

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
 *
 * @param open ダイアログが開いているか。開いたときに、下書きを読み戻す。
 * @returns 入力とエラー、それらを変える関数、フォーカスを移す先の要素を登録する `elements`。
 */
export function useAddWorkItemForm(open: boolean) {
  const router = useRouter();
  const [values, setValues] = useState<AddFormValues>(() => {
    const read = readDraft();
    return read.kind === "draft" ? read.values : createEmptyForm();
  });
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  const [notice, setNotice] = useState<AddedNotice | undefined>(undefined);
  // 失敗した保存の回数。同じ文のエラーが続いても、読み上げで知らせ直すために使う。
  const [failures, setFailures] = useState(0);
  const saving = useRef(false);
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
    writeFailed.current = !writeDraft(values);
  }, [values]);

  useLayoutEffect(() => {
    const field = pendingFocus.current;
    if (field === undefined) return;
    pendingFocus.current = undefined;
    focusField(field, elements.current);
  });

  // 開いたときに、別のタブでの下書きの変化も取り込む。
  useEffect(() => {
    if (!open) return;
    const read: DraftRead = writeFailed.current
      ? { kind: "unavailable" }
      : readDraft();
    setValues((current) => resolveOnOpen(read, current));
  }, [open]);

  // 閉じる動きが終わった後に呼ぶ。閉じた後に届いた結果は、開き直したときに見える。
  const clearFeedback = () => {
    setErrors(NO_ERRORS);
    setNotice(undefined);
  };

  const requestFocus = (field: ErrorField) => {
    pendingFocus.current = field;
  };

  const change = (next: Partial<AddFormValues>) => {
    setValues((current) => ({ ...current, ...next }));
    setNotice(undefined);
  };

  const save = async () => {
    // 保存の途中は、次の保存を受け付けない。状態は描画まで反映されないので、ref で見る。
    if (saving.current) return;
    saving.current = true;
    const submitted = values;
    try {
      const result = await addWorkItem(submitted);
      if (result.ok) {
        // 後ろの一覧に、追加した行が入ってから知らせる。
        // 読み直しに失敗しても、追加はできている。入力を空に戻して知らせる。
        await router.invalidate().catch(() => undefined);
        // 空に戻すと、下書きも消える(writeDraft が空の入力を消す)。
        setValues(createEmptyForm());
        setErrors(NO_ERRORS);
        setNotice({ id: result.id, title: submitted.title.trim() });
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
      saving.current = false;
    }
  };

  return {
    values,
    errors,
    notice,
    failures,
    elements: elements.current,
    setTitle: (title: string) => change({ title }),
    setKind: (kind: string) => {
      if (isWorkItemKind(kind)) change({ kind });
    },
    setDescription: (description: string) => change({ description }),
    focusTitle: () => focusField("title", elements.current),
    save,
    clearFeedback,
  };
}
