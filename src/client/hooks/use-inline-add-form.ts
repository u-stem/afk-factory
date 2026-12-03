import { useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";

import { useInlineInputFocus } from "@/client/hooks/use-inline-input-focus";
import { useSaveState } from "@/client/hooks/use-save-state";
import { type FormErrors, NO_ERRORS } from "@/client/lib/form-errors";

/**
 * 一覧に足す保存の結果。`submit` が API の結果から作る。
 *
 * `added` と `failed` は、最後の結果として残す中身 `announced` を持つ。次の結果まで残る。
 * 読み上げる文のほか、結果に結んで欄の周りに出すもの(リポジトリの候補など)も入れてよい。エラーと同じ描画で替わるため。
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
 * 入力の代わりに、選んだ値を送ることもできる(リポジトリの候補など)。成功したら、そのときも入力欄を空にする。
 *
 * @param submit 送る値を受け取り、API を呼んで、結果を返す関数。保存のたびに、その描画で渡されたものを使う。
 * @returns 入力 `value` とそれを変える `setValue`、エラー `errors`、保存の途中か `saving`、
 *   保存が少し続いたか `pending`、入力欄に渡す `inputRef`、入力欄へ移す `focusInput`、
 *   保存する `save`(入力の代わりに送る値を渡せる)、その値を送っている途中ならその値 `choosing`、
 *   最後の結果 `announcement`(`announced` に、知らせるたびに増える `key` を足したもの)。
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
  const [choosing, setChoosing] = useState<string | undefined>(undefined);
  const announcements = useRef(0);
  // ダイアログの外の欄なので、開いたままとして扱う(useSaveState の JSDoc)。
  const saveState = useSaveState(true);
  const { inputRef, focusInput, focusInputAfterRender } = useInlineInputFocus();

  const save = async (chosen?: string) => {
    // 保存の途中は、次の保存を受け付けない。状態は描画まで反映されないので、ref で見る。
    if (saveState.isSaving()) return;
    saveState.startSaving();
    setChoosing(chosen);
    const typed = value;
    const submitted = chosen ?? typed;
    try {
      const outcome = await submit(submitted);
      if (outcome.kind === "handled") return;
      announcements.current += 1;
      const key = announcements.current;
      if (outcome.kind === "added") {
        // 一覧に行が入ってから、入力を空にして知らせる。読み直しに失敗しても、登録はできている。
        await router.invalidate().catch(() => undefined);
        // 選んだ値を送ったときも、その値を選ばせた入力を空にする。
        setValue((current) => (current === typed ? "" : current));
        setErrors(NO_ERRORS);
        setAnnouncement({ ...outcome.announced, key });
        // 「追加」や選んだ値を押したときも、続けて打てるよう、入力欄へ戻す。
        focusInputAfterRender();
        return;
      }
      // 前のエラーは、結果が出てから一度に置き換える。先に消すと、文が消えて現れるちらつきになる。
      setErrors(outcome.errors);
      setAnnouncement({ ...outcome.announced, key });
      focusInputAfterRender();
    } finally {
      saveState.stopSaving();
      setChoosing(undefined);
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
    choosing,
    announcement,
  };
}
