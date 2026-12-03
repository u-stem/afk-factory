import { useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";

import { useInlineInputFocus } from "@/client/hooks/use-inline-input-focus";
import { useSaveState } from "@/client/hooks/use-save-state";
import { type FormErrors, NO_ERRORS } from "@/client/lib/form-errors";

/**
 * 一覧に足す保存の結果。`submit` が API の結果から作る。
 *
 * `added` と `failed` は、読み上げで知らせる中身 `announced` を持つ。
 * `handled` は、`submit` が扱い終えたこと(足す先がもうないなど)を表す。入力もエラーも変えず、知らせない。
 */
export type InlineAddOutcome<Field extends string, Announced extends object> =
  | { readonly kind: "added"; readonly announced: Announced }
  | {
      readonly kind: "failed";
      readonly errors: FormErrors<Field>;
      readonly announced: Announced;
    }
  | { readonly kind: "handled" };

/**
 * ダイアログの外の、一覧に足すための入力欄の、入力、エラー、保存を扱う。
 *
 * 保存中の状態は `useSaveState` に、開いたままとして扱わせる。
 * 速い保存では保存中の表示を出さず、少し続いたときだけ出す。保存の途中は、次の保存を受け付けない。
 * 成功したら、一覧を読み直してから、入力欄を空にし、フォーカスを入力欄に置く。トーストは出さない。
 * 保存の途中に打ち足した入力は、消さない。
 * 失敗したら、欄の下にエラーを出し、フォーカスを入力欄に置く。
 * 待つ間に、利用者がフォーカスをフォームの外へ移していたら、引き戻さない。
 *
 * @param submit 送る入力を受け取り、API を呼んで、結果を返す関数。保存のたびに、その描画で渡されたものを使う。
 * @returns 入力 `value` とそれを変える `setValue`、エラー `errors`、保存の途中か `saving`、
 *   保存が少し続いたか `pending`、入力欄に渡す `inputRef`、入力欄へ移す `focusInput`、保存する `save`、
 *   読み上げる結果 `announcement`(`announced` に、知らせるたびに増える `key` を足したもの)。
 *   `key` で、同じ文が続いても、読み上げで知らせ直せる。
 *   `focusInput` は、描画をまたいでも同じものを返す。
 */
export function useInlineAddForm<
  Field extends string,
  Announced extends object,
>(submit: (submitted: string) => Promise<InlineAddOutcome<Field, Announced>>) {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [errors, setErrors] = useState<FormErrors<Field>>(NO_ERRORS);
  const [announcement, setAnnouncement] = useState<
    (Announced & { readonly key: number }) | undefined
  >(undefined);
  const announcements = useRef(0);
  // ダイアログの外の欄なので、開いたままとして扱う(useSaveState の JSDoc)。
  const saveState = useSaveState(true);
  const { inputRef, focusInput, focusInputAfterRender } = useInlineInputFocus();

  const save = async () => {
    // 保存の途中は、次の保存を受け付けない。状態は描画まで反映されないので、ref で見る。
    if (saveState.isSaving()) return;
    saveState.startSaving();
    const submitted = value;
    try {
      const outcome = await submit(submitted);
      if (outcome.kind === "handled") return;
      announcements.current += 1;
      const key = announcements.current;
      if (outcome.kind === "added") {
        // 一覧に行が入ってから、入力を空にして知らせる。読み直しに失敗しても、登録はできている。
        await router.invalidate().catch(() => undefined);
        setValue((current) => (current === submitted ? "" : current));
        setErrors(NO_ERRORS);
        setAnnouncement({ ...outcome.announced, key });
        // 「追加」を押したときも、続けて打てるよう、入力欄へ戻す。
        focusInputAfterRender();
        return;
      }
      // 前のエラーは、結果が出てから一度に置き換える。先に消すと、文が消えて現れるちらつきになる。
      setErrors(outcome.errors);
      setAnnouncement({ ...outcome.announced, key });
      focusInputAfterRender();
    } finally {
      saveState.stopSaving();
    }
  };

  return {
    value,
    setValue,
    errors,
    saving: saveState.saving,
    pending: saveState.pending,
    inputRef,
    focusInput,
    save,
    announcement,
  };
}
