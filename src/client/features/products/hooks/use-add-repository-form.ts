import { useRouter } from "@tanstack/react-router";
import { useCallback, useRef, useState } from "react";

import { addRepository } from "@/client/features/products/api/products-api";
import {
  type RepositoryFormErrors,
  repositorySaveFailureErrors,
} from "@/client/features/products/lib/product-errors";
import { useFocusAfterRender } from "@/client/hooks/use-focus-after-render";
import { useSaveState } from "@/client/hooks/use-save-state";
import { NO_ERRORS } from "@/client/lib/form-errors";
import { focusMainHeadingIfLost, isFocusLost } from "@/client/lib/main-content";

/**
 * 読み上げで知らせる、最後の登録の結果。
 *
 * `key` は知らせるたびに増やす。同じ文が続いても、読み上げで知らせ直すため。
 * 成功は、登録したリポジトリの ID と、送った入力を持つ。正式な表記は、読み直した一覧から引く(`addedRepositoryName`)。
 */
type Announcement =
  | {
      readonly key: number;
      readonly kind: "added";
      readonly id: string;
      readonly submitted: string;
    }
  | { readonly key: number; readonly kind: "failed"; readonly text: string };

/**
 * プロダクトの設定の画面で、リポジトリを登録する入力欄の、入力、エラー、保存を扱う。
 *
 * ダイアログの外の欄なので、保存中の状態は `useSaveState` に、開いたままとして扱わせる。
 * 速い保存では保存中の表示を出さず、`gh` を待つ数秒の間だけ出す。保存の途中は、次の保存を受け付けない。
 * 成功したら、一覧を読み直してから、入力欄を空にし、フォーカスを入力欄に置く。トーストは出さない。
 * 保存の途中に打ち足した入力は、消さない。
 * 失敗したら、欄の下にエラーを出し、フォーカスを入力欄に置く。
 * 待つ間に、利用者がフォーカスをフォームの外へ移していたら、引き戻さない。
 * プロダクトがもうなければ(別のタブで消したなど)、エラーを出さずに読み直す。
 * 画面が「見つかりません」になり、サイドバーからも消える。入力欄は画面と一緒に消えるので、行き場を失ったフォーカスを見出しへ移す。
 *
 * @param productId 登録先のプロダクトの ID。
 * @returns 入力 `value` とそれを変える `setValue`、エラー `errors`、保存の途中か `saving`、
 *   保存が少し続いたか `pending`、入力欄に渡す `inputRef`、入力欄へ移す `focusInput`、保存する `save`、
 *   読み上げる結果 `announcement`。`focusInput` は、描画をまたいでも同じものを返す。
 */
export function useAddRepositoryForm(productId: string) {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [errors, setErrors] = useState<RepositoryFormErrors>(NO_ERRORS);
  const [announcement, setAnnouncement] = useState<Announcement | undefined>(
    undefined,
  );
  const announcements = useRef(0);
  // ダイアログの外の欄なので、開いたままとして扱う(useSaveState の JSDoc)。
  const saveState = useSaveState(true);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const focusInput = useCallback(() => {
    inputRef.current?.focus();
  }, []);
  // 保存の結果を描いてから移す。成功では入力が空になる前、失敗ではエラーの属性が付く前に移さないため。
  // `gh` を待つ数秒の間に、フォームの外(行のリンクなど)へ移っていたら、そこから引き戻さない。
  const requestFocus = useFocusAfterRender<"repository">(() => {
    const input = inputRef.current;
    const active = document.activeElement;
    if (input?.form?.contains(active) === true || isFocusLost(active)) {
      focusInput();
    }
  });

  const save = async () => {
    // 保存の途中は、次の保存を受け付けない。状態は描画まで反映されないので、ref で見る。
    if (saveState.isSaving()) return;
    saveState.startSaving();
    const submitted = value;
    try {
      const result = await addRepository(productId, { repository: submitted });
      // プロダクトを消すときと同じに扱う(use-delete-product.ts の見つからないとき)。
      if (!result.ok && result.reason === "not_found") {
        await router.invalidate().catch(() => undefined);
        focusMainHeadingIfLost();
        return;
      }
      announcements.current += 1;
      const key = announcements.current;
      if (result.ok) {
        // 一覧に行が入ってから、入力を空にして知らせる。読み直しに失敗しても、登録はできている。
        await router.invalidate().catch(() => undefined);
        setValue((current) => (current === submitted ? "" : current));
        setErrors(NO_ERRORS);
        setAnnouncement({ key, kind: "added", id: result.id, submitted });
        // 「追加」を押したときも、続けて打てるよう、入力欄へ戻す。
        requestFocus("repository");
        return;
      }
      // 前のエラーは、結果が出てから一度に置き換える。先に消すと、文が消えて現れるちらつきになる。
      const next = repositorySaveFailureErrors(result);
      setErrors(next);
      setAnnouncement({
        key,
        kind: "failed",
        text: next.fields.repository ?? next.form ?? "",
      });
      requestFocus("repository");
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
