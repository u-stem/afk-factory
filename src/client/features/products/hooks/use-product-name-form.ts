import { useLayoutEffect, useRef, useState } from "react";

import type { NameSaveFailure } from "@/client/features/products/api/products-api";
import {
  type NameFormErrors,
  nameSaveFailureErrors,
} from "@/client/features/products/lib/product-errors";
import { useFocusAfterRender } from "@/client/hooks/use-focus-after-render";
import { useFormDialogLifecycle } from "@/client/hooks/use-form-dialog-lifecycle";
import { useSaveState } from "@/client/hooks/use-save-state";
import { NO_ERRORS } from "@/client/lib/form-errors";
import { judgeSaveSession } from "@/client/lib/save-session";

/** 名前を保存する関数が、成功した後に使う操作。 */
type SaveControls = {
  /** ダイアログが、保存を始めたときの開き方のまま開いているか。保存の途中に閉じられていれば、開き直されていても false。 */
  readonly isOpen: () => boolean;
  /** 保存に成功した後に閉じる。閉じる動きが終わるまで、保存中の表示を変えない。 */
  readonly closeAfterSuccess: () => void;
};

/**
 * 名前を保存する関数。
 *
 * 成功したら、閉じる前に済ませること(読み直しなど)を待ってから `closeAfterSuccess` を呼び、undefined を返す。
 * 失敗したら、`closeAfterSuccess` を呼ばずに理由を返す。
 */
type SubmitName = (
  name: string,
  controls: SaveControls,
) => Promise<NameSaveFailure | undefined>;

// 入力欄へフォーカスを移し、文字の末尾にカーソルを置く。
function focusAtEnd(input: HTMLInputElement | null) {
  if (input === null) return;
  input.focus();
  const end = input.value.length;
  input.setSelectionRange(end, end);
}

/**
 * 名前だけを入力するダイアログ(プロダクトの追加と、名前の変更)の、入力、エラー、保存、開閉を扱う。
 *
 * 下書きは持たない。開いたときと、閉じる動きが終わったときに、入力を `initialName` に戻す。
 * 保存中の表示は `useSaveState` が扱う。速い保存では出さず、成功して閉じるときは、閉じる動きが終わるまで変えない。
 * 保存に失敗して名前の欄にエラーがあれば、描画の後に名前の欄へフォーカスを移す。
 *
 * @param open ダイアログが開いているか。
 * @param initialName 開いたときの名前。追加では空文字、名前の変更では今の名前。
 * @param close ダイアログを閉じる関数。保存に成功したときに呼ぶ。
 * @param restoreFocus 閉じる動きが終わったときに、フォーカスを戻す関数。
 * @param discardFocusReturn 画面を移ったせいで閉じ終えたときに、`restoreFocus` の代わりに呼ぶ関数。
 * @param submit 名前を保存する関数。
 * @returns 入力 `name` とそれを変える `setName`、エラー `errors`、開いた回数 `session`(エラーの欄の `key` に使う)、失敗の回数 `failures`(同じ文のエラーを読み上げ直すため)、
 *   保存の途中か `saving`、保存が少し続いたか `pending`、名前の欄に渡す `inputRef`、名前の欄へ移す `focusName`、
 *   保存する `save`、`FormDialog` にそのまま渡す `dialogProps`。
 */
export function useProductNameForm({
  open,
  initialName,
  close,
  restoreFocus,
  discardFocusReturn,
  submit,
}: {
  open: boolean;
  initialName: string;
  close: () => void;
  restoreFocus: () => void;
  discardFocusReturn: () => void;
  submit: SubmitName;
}) {
  const [name, setName] = useState(initialName);
  const [errors, setErrors] = useState<NameFormErrors>(NO_ERRORS);
  const saveState = useSaveState(open);
  const inputRef = useRef<HTMLInputElement | null>(null);
  // 保存に成功して閉じるときに残した保存中の状態を、閉じる動きの終わりで下ろすか(useSaveState の releaseAfterClose)。
  // 保存の途中に閉じただけのときは下ろさない。送っている間に、次の保存を受けてしまうため。
  const releaseOnClose = useRef(false);
  // 開いた回数。保存の途中に閉じて開き直されたとき、古い保存の結果が新しい開き方に触れないよう、保存の始めと比べる。
  const opens = useRef(0);
  // 描画に使う、開いた回数。エラーの欄を開き方ごとに作り直し、前の開き方のエラーが畳まれる動きを見せないために、key に使う。
  const [session, setSession] = useState(0);

  const focusName = () => focusAtEnd(inputRef.current);
  const requestNameFocus = useFocusAfterRender<"name">(focusName);

  // 入力とエラーを、初めの値に戻す。成功して残しておいた保存中の状態も、ここで下ろす。
  const restart = () => {
    if (releaseOnClose.current) {
      releaseOnClose.current = false;
      saveState.releaseAfterClose();
    }
    setName(initialName);
    setErrors(NO_ERRORS);
  };

  // 開くたびに、初めの値から始める。描画の前に戻すので、閉じる動きの途中に開き直しても、古い入力が一瞬も見えない。
  // 名前の変更では、別のタブで変わった今の名前から始まる。
  useLayoutEffect(() => {
    if (open) {
      opens.current += 1;
      // 描画の前に、エラーを消すのと同時に替える。替えた欄は、出る動きの終わりを待たずに外れる。
      setSession(opens.current);
      restart();
    }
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
    saveState.startSaving();
    const startedAt = opens.current;
    const sessionOf = () =>
      judgeSaveSession({
        open: saveState.isOpen(),
        startedAt,
        opens: opens.current,
      });
    // 保存中の状態を、閉じる動きの後(restart)まで残すか。
    const outcome = { closing: false };
    // 保存中の状態を残したまま、閉じる動きの終わりを待つ。成功して閉じるときと、閉じた後に結果が届いたときに使う。
    const holdUntilClosed = () => {
      // 開き直されていれば、開き直した後の入力と保存中の状態に触れない。保存中の状態は、下の finally で下ろす。
      if (sessionOf() === "superseded") return;
      outcome.closing = true;
      releaseOnClose.current = true;
      // 閉じる動きがもう終わっていれば、すぐ戻す。閉じる途中なら、動きの終わり(resetAfterClose)で戻る。
      // 開いていないので、`close` は呼ばれない。
      saveState.closeAfterSuccess(close, restart);
    };
    try {
      const failure = await submit(name, {
        isOpen: () => sessionOf() === "current",
        closeAfterSuccess: holdUntilClosed,
      });
      if (failure === undefined) return;
      // 閉じた後に届いた失敗は見せない。閉じていく中身に、エラーや保存中の表示の変化が出て、ちらつくため。
      // 入力は、閉じる動きの終わりで戻る。
      // 開き直されていたときも、古い入力のエラーを新しい開き方に出さない。
      if (sessionOf() !== "current") {
        holdUntilClosed();
        return;
      }
      // 前のエラーは、結果が出てから一度に置き換える。先に消すと、文が消えて現れるちらつきになる。
      const next = nameSaveFailureErrors(failure);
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
    session,
    failures: saveState.failures,
    saving: saveState.saving,
    pending: saveState.pending,
    inputRef,
    focusName,
    save,
    dialogProps,
  };
}
