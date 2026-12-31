import { useRouter } from "@tanstack/react-router";
import { useLayoutEffect, useRef, useState } from "react";

import { notifyDone, notifyError } from "@/client/components/toaster";
import { createExtensionRepository } from "@/client/features/products/api/products-api";
import {
  createdMessage,
  createFailureErrors,
  defaultRepositoryName,
  notLinkedNotice,
  notLinkedToast,
  OCCUPIED_MESSAGE,
} from "@/client/features/products/lib/create-extension";
import { useFocusAfterRender } from "@/client/hooks/use-focus-after-render";
import { useFormDialogLifecycle } from "@/client/hooks/use-form-dialog-lifecycle";
import { useSaveState } from "@/client/hooks/use-save-state";
import { type FormErrors, NO_ERRORS } from "@/client/lib/form-errors";
import { focusMainHeadingIfLost } from "@/client/lib/main-content";

// 入力欄へフォーカスを移し、文字をすべて選ぶ。初めの値は提案なので、そのまま打ち替えられるようにする。
function focusAndSelect(
  input: HTMLInputElement | null,
  options?: FocusOptions,
) {
  if (input === null) return;
  input.focus(options);
  input.select();
}

/**
 * 拡張リポジトリを新しく作るダイアログの、入力、エラー、保存、開閉を扱う。
 *
 * 開くたびに、プロダクトの名前から作った名前を入力欄に入れる(`defaultRepositoryName`)。下書きは持たない。
 * 保存中の表示は `useSaveState` が扱う。速い保存では出さず、成功して閉じるときは、閉じる動きが終わるまで変えない。
 * 結果ごとの扱いは次のとおり。
 * - 作って結べた: 読み直しを待ってから閉じ、1文のトーストで知らせる。テンプレートを push できなかったときは、エラーのトーストで、同じ文に言う
 * - 名前の欄の理由(決まりに合わない、GitHub が断った、gh で問い合わせられない): 欄の下に出し、名前の欄へフォーカスを移す。ダイアログは開いたまま
 * - 上限、作ったかどうか分からない: 保存の操作の近くに出す。ダイアログは開いたまま
 * - もう結んでいる、プロダクトがない: 何も作っていないので、読み直してから閉じる
 * - 作ったが結べなかった: GitHub にリポジトリが残っているので、読み直してから閉じ、トーストと、欄の下の知らせ(`onNotLinked`)で、名前を知らせる
 *
 * @param open ダイアログが開いているか。
 * @param productId 作ったリポジトリを結ぶプロダクトの ID。
 * @param productName 入力欄の初めの値を作る、プロダクトの名前。
 * @param close ダイアログを閉じる関数。
 * @param restoreFocus 閉じる動きが終わったときに、フォーカスを戻す関数。
 * @param discardFocusReturn 画面を移ったせいで閉じ終えたときに、`restoreFocus` の代わりに呼ぶ関数。
 * @param onNotLinked 作ったが結べなかったときに、欄の下に出す文を渡して呼ぶ関数。
 * @returns 入力 `name` とそれを変える `setName`、エラー `errors`、開いた回数 `session`(エラーの欄の `key` に使う)、
 *   失敗の回数 `failures`、保存の途中か `saving`、保存が少し続いたか `pending`、名前の欄に渡す `inputRef`、
 *   名前の欄へ移す `focusName`、保存する `save`、`FormDialog` にそのまま渡す `dialogProps`。
 */
export function useCreateExtensionForm({
  open,
  productId,
  productName,
  close,
  restoreFocus,
  discardFocusReturn,
  onNotLinked,
}: {
  open: boolean;
  productId: string;
  productName: string;
  close: () => void;
  restoreFocus: () => void;
  discardFocusReturn: () => void;
  onNotLinked: (notice: string) => void;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [errors, setErrors] = useState<FormErrors<"name">>(NO_ERRORS);
  const saveState = useSaveState(open);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const focusName = (options?: FocusOptions) =>
    focusAndSelect(inputRef.current, options);
  const requestNameFocus = useFocusAfterRender<"name">(() => focusName());

  // 入力とエラーを、初めの値に戻す。
  const restart = () => {
    setName(defaultRepositoryName(productName));
    setErrors(NO_ERRORS);
  };

  // 開くたびに、初めの値から始める。描画の前に戻すので、閉じる動きの途中に開き直しても、古い入力が一瞬も見えない。
  useLayoutEffect(() => {
    if (open) restart();
    // 開閉が変わったときだけ動かす。
  }, [open]);

  const dialogProps = useFormDialogLifecycle({
    open,
    focusFirst: focusName,
    // 閉じる動きが終わってから戻す。動きの途中で戻すと、入力とエラーが消えるちらつきになる。
    resetAfterClose: () => {
      saveState.markCloseSettled();
      restart();
    },
    restoreFocus,
    discardFocusReturn,
  });

  const save = async () => {
    // 保存の途中と、成功して閉じる動きを待つ間は、次の保存を受け付けない。状態は描画まで反映されないので、ref で見る。
    if (saveState.isSaving()) return;
    const sessionOf = saveState.startSaving();
    // 保存中の状態を、閉じる動きの後まで残すか(useSaveState が下ろす)。
    const outcome = { closing: false };
    // 読み直しを待ってから閉じる。読み直しに失敗しても、結果は変わらない。
    const reloadAndClose = async () => {
      await router.invalidate().catch(() => undefined);
      // 開き直されていれば、開き直した後の開き方を閉じない。
      if (sessionOf() === "superseded") {
        outcome.closing = saveState.holdIfClosed();
        return;
      }
      outcome.closing = true;
      saveState.closeAfterSuccess(close, restart);
    };
    try {
      const result = await createExtensionRepository(productId, { name });
      if (result.ok) {
        await reloadAndClose();
        const message = createdMessage(result.fullName, result.templatePushed);
        // テンプレートを push できなかったときは、見落とされないよう、エラーのトーストにする。
        if (result.templatePushed) notifyDone(message);
        else notifyError(message);
        return;
      }
      if (result.reason === "not_found") {
        // プロダクトを消すときと同じに扱う。何も作っていない。欄は画面と一緒に消えるので、フォーカスは本文の見出しへ移す。
        await reloadAndClose();
        focusMainHeadingIfLost();
        return;
      }
      if (result.reason === "occupied") {
        await reloadAndClose();
        notifyError(OCCUPIED_MESSAGE);
        return;
      }
      if (result.reason === "not_linked") {
        await reloadAndClose();
        notifyError(notLinkedToast(result.fullName));
        onNotLinked(notLinkedNotice(result.fullName, result.templatePushed));
        return;
      }
      // 開き直されていたときも、古い入力のエラーを新しい開き方に出さない。
      if (sessionOf() !== "current") {
        outcome.closing = saveState.holdIfClosed();
        return;
      }
      // 前のエラーは、結果が出てから一度に置き換える。先に消すと、文が消えて現れるちらつきになる。
      const next = createFailureErrors(result);
      setErrors(next);
      saveState.countFailure();
      if (next.fields.name !== undefined) requestNameFocus("name");
    } finally {
      if (!outcome.closing) saveState.stopSaving();
    }
  };

  return {
    name,
    setName,
    errors,
    session: saveState.session,
    failures: saveState.failures,
    saving: saveState.saving,
    pending: saveState.pending,
    inputRef,
    focusName,
    save,
    dialogProps,
  };
}
