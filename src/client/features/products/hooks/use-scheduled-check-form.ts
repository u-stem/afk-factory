import { useRouter } from "@tanstack/react-router";
import { useLayoutEffect, useRef, useState } from "react";

import {
  fetchScheduledChecks,
  saveScheduledCheck,
  type ScheduledCheckRow,
} from "@/client/features/products/api/products-api";
import {
  saveScheduledCheckFailureMessage,
  type ScheduledCheckDraft,
  scheduledCheckDraftOf,
  scheduleOfDraft,
  TIME_REQUIRED_MESSAGE,
} from "@/client/features/products/lib/scheduled-check-form";
import { useFocusAfterRender } from "@/client/hooks/use-focus-after-render";
import { useFormDialogLifecycle } from "@/client/hooks/use-form-dialog-lifecycle";
import { useSaveState } from "@/client/hooks/use-save-state";
import { type FormErrors, NO_ERRORS } from "@/client/lib/form-errors";

/** 窓が見せて、保存すると承認したことになる登録。 */
type Shown = NonNullable<ScheduledCheckRow["registration"]>;

/**
 * 点検の設定の窓の、入力、エラー、保存、開閉を扱う。
 *
 * 見せるコマンドは、開いたときのものに留める。裏の読み直しで、見ている間に黙って替わり、見ていないコマンドを承認してしまわないため。
 * 保存のときにファイルのコマンドが変わっていたら(`command_changed`)、今のコマンドに替えて、文を出し、もう一度の保存を待つ。
 * 開くたびに、今の設定から始める。下書きは持たない。
 *
 * @param open ダイアログが開いているか。
 * @param productId プロダクトの ID。
 * @param row 設定する点検の、開いたときの姿。`registration` と `name` を持つ行だけを渡す。
 * @param close ダイアログを閉じる関数。
 * @param restoreFocus 閉じる動きが終わったときに、フォーカスを戻す関数。
 * @param discardFocusReturn 画面を移ったせいで閉じ終えたときに、`restoreFocus` の代わりに呼ぶ関数。
 * @returns 入力 `draft` とそれを変える `update`、見せる登録 `shown`、エラー `errors`、開いた回数 `session`、失敗の回数 `failures`、
 *   保存の途中か `saving`、保存が少し続いたか `pending`、最初の欄と時刻の欄に渡す `firstRef` と `timeRef`、保存する `save`、`FormDialog` に渡す `dialogProps`。
 */
export function useScheduledCheckForm({
  open,
  productId,
  row,
  close,
  restoreFocus,
  discardFocusReturn,
}: {
  open: boolean;
  productId: string;
  row: ScheduledCheckRow;
  close: () => void;
  restoreFocus: () => void;
  discardFocusReturn: () => void;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<ScheduledCheckDraft>(() =>
    scheduledCheckDraftOf(row.setting),
  );
  const [shown, setShown] = useState<Shown | null>(row.registration);
  const [errors, setErrors] = useState<FormErrors<"time">>(NO_ERRORS);
  const saveState = useSaveState(open);
  const firstRef = useRef<HTMLButtonElement | null>(null);
  const timeRef = useRef<HTMLInputElement | null>(null);
  const requestTimeFocus = useFocusAfterRender<"time">(() =>
    timeRef.current?.focus(),
  );

  const restart = () => {
    setDraft(scheduledCheckDraftOf(row.setting));
    setShown(row.registration);
    setErrors(NO_ERRORS);
  };

  // 開くたびに、今の設定から始める。描画の前に戻すので、古い入力が一瞬も見えない。
  useLayoutEffect(() => {
    if (open) restart();
    // 開閉が変わったときだけ動かす。
  }, [open]);

  const dialogProps = useFormDialogLifecycle({
    open,
    focusFirst: (options) => firstRef.current?.focus(options),
    // 閉じる動きが終わってから戻す。動きの途中で戻すと、入力が替わるちらつきになる。
    resetAfterClose: () => {
      saveState.markCloseSettled();
      restart();
    },
    restoreFocus,
    discardFocusReturn,
  });

  // 今のファイルの登録に替える。読めないか、もう登録がなければ、見せているものを残す。
  const showLatest = async (isCurrent: () => boolean) => {
    const rows = await fetchScheduledChecks(productId).catch(() => undefined);
    const latest = rows?.find(
      ({ repository, name }) =>
        repository.id === row.repository.id && name === row.name,
    );
    if (latest?.registration && isCurrent()) setShown(latest.registration);
  };

  const save = async () => {
    if (saveState.isSaving() || shown === null || row.name === null) return;
    const schedule = scheduleOfDraft(draft);
    if (schedule === undefined) {
      setErrors({ fields: { time: TIME_REQUIRED_MESSAGE }, form: undefined });
      requestTimeFocus("time");
      return;
    }
    const sessionOf = saveState.startSaving();
    // 保存中の状態を、閉じる動きの後まで残すか(useSaveState が下ろす)。
    let closing = false;
    try {
      const result = await saveScheduledCheck(productId, {
        repositoryId: row.repository.id,
        name: row.name,
        command: shown.run,
        // 初めて設定したら有効にし、無効な点検は無効のままにする。切り替えるのは、詳細の「有効にする」と「無効にする」である。
        enabled: row.setting?.enabled ?? true,
        schedule,
        passGhLogin: draft.passGhLogin,
      });
      if (!result.ok && result.reason === "command_changed") {
        await showLatest(() => sessionOf() === "current");
      }
      // 断られたときも、今の状態を出すために読み直す。
      await router.invalidate().catch(() => undefined);
      if (result.ok && sessionOf() !== "superseded") {
        closing = true;
        saveState.closeAfterSuccess(close, restart);
        return;
      }
      // 開き直されていたときは、古い入力の結果を、新しい開き方に出さない。
      if (result.ok || sessionOf() !== "current") {
        closing = saveState.holdIfClosed();
        return;
      }
      setErrors({ fields: {}, form: saveScheduledCheckFailureMessage(result) });
      saveState.countFailure();
    } finally {
      if (!closing) saveState.stopSaving();
    }
  };

  return {
    draft,
    update: (changes: Partial<ScheduledCheckDraft>) =>
      setDraft((current) => ({ ...current, ...changes })),
    shown,
    errors,
    session: saveState.session,
    failures: saveState.failures,
    saving: saveState.saving,
    pending: saveState.pending,
    firstRef,
    timeRef,
    save,
    dialogProps,
  };
}
