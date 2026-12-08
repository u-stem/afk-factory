import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { notifyError } from "@/client/components/toaster";
import type {
  ApprovalConfig,
  ApprovalFailure,
  ShownPreparation,
} from "@/client/features/products/api/products-api";
import {
  approvalFailureErrors,
  type ApprovalField,
  checkField,
  firstApprovalErrorField,
  rowField,
} from "@/client/features/products/lib/approval-errors";
import {
  appendRow,
  type ApprovalDraft,
  approvalDraftKey,
  approvalDraftPrefix,
  type ApprovalFormValues,
  type ApprovalList,
  createRowIds,
  parseApprovalDraft,
  rowAfterRemoval,
  serializeApprovalDraft,
  toApprovalConfig,
  toFormValues,
  updateRow,
  withoutRow,
} from "@/client/features/products/lib/approval-form";
import { preparationFailureMessage } from "@/client/features/products/lib/preparation-text";
import { useFocusAfterRender } from "@/client/hooks/use-focus-after-render";
import { useSaveState } from "@/client/hooks/use-save-state";
import {
  readStoredDraft,
  removeOtherStoredDrafts,
  writeStoredDraft,
} from "@/client/lib/draft-storage";
import { type FormErrors, NO_ERRORS } from "@/client/lib/form-errors";

/** ダイアログを開いたときに固定する、見せた試みと版と、初めの値。開いている間に状態が替わっても、見せたものだけを承認するため。 */
export type ApprovalSnapshot = {
  readonly shown: ShownPreparation;
  readonly initial: ApprovalConfig;
  /** 案の `CLAUDE.md` を足すかの、初めの値。見せた案が `CLAUDE.md` を持たなければ null で、ダイアログはスイッチを出さない。 */
  readonly claudeMd: boolean | null;
};

// 行を足したときに、フォーカスを移す欄。行の先頭の欄にする。
function firstFieldOf(list: ApprovalList, id: string): ApprovalField {
  return list === "checks" ? checkField(id, "name") : rowField(list, id);
}

// 欄へフォーカスを移す。入力欄では、文字の末尾にカーソルを置く。
function focusElement(element: HTMLElement | undefined) {
  if (element === undefined) return;
  element.focus();
  if (
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement
  ) {
    const end = element.value.length;
    element.setSelectionRange(end, end);
  }
}

/**
 * 確かめのダイアログの入力、エラー、下書き、承認の送信を扱う。
 *
 * 入力が初めの値と違うあいだは、変わるたびに下書きとして localStorage に保存する。下書きは、リポジトリ、試み、版ごとに分ける。
 * 開いたときに下書きがあれば戻し、なければ初めの値から始める。同じリポジトリの、ほかの試みと版の下書きは、もう承認できないので消す。
 * 「破棄」と承認の成功は、下書きをすぐ消し、入力を初めの値に戻すのは、ダイアログが閉じる動きを終えた後にする。
 * 承認に成功したら、読み直しを待ってから閉じる(`approve` が読み直す)。閉じた時点で、後ろの画面に新しい状態が出ているようにするため。
 * 見せた後に試みか版が替わっていたとき(409)と、リポジトリかプロダクトがなくなっていたとき(404)も、読み直してから閉じる。
 * 見せた案はもう承認できないためである。理由は、閉じ終えてからエラーのトーストで知らせる。開いている間は、トーストが読み上げから外れるため。
 * 欄の誤り(400)は、欄の下に出し、最初の誤りの欄へフォーカスを移す。通信とサーバーの失敗は、保存の操作の近くに出す。どちらも入力を残す。
 * 承認の途中に閉じて開き直されたら、前の開き方で始めた承認の結果は、開き直した後の入力、エラー、下書き、開閉に触れない。
 *
 * @param repositoryId リポジトリの行の ID。下書きのキーに使う。
 * @param snapshot ダイアログを開いたときの、見せた試みと版と、初めの値。開くたびに替わる。
 * @param open ダイアログが開いているか。開いたときに、下書きを読み戻す。
 * @param close ダイアログを閉じる関数。
 * @param approve 承認を送り、成功、409、404 のときは読み直してから結果を返す関数(`usePreparation` の `approve`)。
 * @returns 入力 `values` とエラー `errors`、それらを変える関数、フォーカスを移す先の要素を登録する `register`。
 *   `changed` は、入力が初めの値と違うか(「破棄」を出すか)。`saving`、`pending`、`failures`、`session` の意味は `useSaveState` と同じ。
 *   `addRow` は並びの末尾に行を足し、その行の先頭の欄へフォーカスを移す。
 *   `removeRow` は行を消し、次の行(なければ前の行、どちらもなければ並びの「足す」)へフォーカスを移す。
 *   `discard` は下書きを捨てる。閉じる動きが終わったら、`resetAfterClose` を呼ぶこと。
 */
export function useApprovalForm({
  repositoryId,
  snapshot,
  open,
  close,
  approve,
}: {
  repositoryId: string;
  snapshot: ApprovalSnapshot;
  open: boolean;
  close: () => void;
  approve: (
    shown: ShownPreparation,
    config: ApprovalConfig,
    claudeMd: boolean,
  ) => Promise<{ readonly ok: true } | ApprovalFailure>;
}) {
  const [nextId] = useState(createRowIds);
  const { preparationId, version } = snapshot.shown;
  const key = approvalDraftKey(repositoryId, preparationId, version);
  // 初めの値。`CLAUDE.md` の案がなければ、足さない(スイッチも出さない)。
  const initial: ApprovalDraft = {
    config: snapshot.initial,
    claudeMd: snapshot.claudeMd ?? false,
  };
  // 入力と、その入力を書く下書きのキー。開いたときに、新しい試みと版の入力に替える。
  const [form, setForm] = useState<{
    readonly key: string;
    readonly values: ApprovalFormValues;
  }>(() => ({ key, values: toFormValues(initial, nextId) }));
  const { values } = form;
  const [errors, setErrors] = useState<FormErrors<ApprovalField>>(NO_ERRORS);
  const saveState = useSaveState(open);
  // 「破棄」か、閉じる承認の結果の後、閉じる動きが終わるまで入力を残すための印。動きの途中で戻すと、入力が替わるちらつきになる。
  const discarding = useRef(false);
  // 閉じ終えてから出す、エラーのトーストの文。
  const noticeAfterClose = useRef<string | undefined>(undefined);
  // 最新の描画の入力。承認の結果を待つ処理は、待ち始めた描画の古い入力を持っているため、こちらを読む。
  const latestValues = useRef(values);
  useLayoutEffect(() => {
    latestValues.current = values;
  });

  const elements = useRef(new Map<ApprovalField, HTMLElement>());
  const requestFocus = useFocusAfterRender((field: ApprovalField) => {
    focusElement(elements.current.get(field));
  });

  // 開いたときに、下書きと初めの値を読み直す。古い入力が一瞬でも描かれないよう、描画の前に済ませる。
  useLayoutEffect(() => {
    if (!open) return;
    // 閉じる動きが終わる前に開き直されたときは、破棄を済ませる。
    const wasDiscarding = discarding.current;
    discarding.current = false;
    // 前の開き方のエラーは、前に送った入力のものなので出さない。
    setErrors(NO_ERRORS);
    removeOtherStoredDrafts(approvalDraftPrefix(repositoryId), key);
    const read = readStoredDraft(key, parseApprovalDraft);
    // 保存が使えないときは、同じ試みと版の打ちかけの入力を残す。
    if (read.kind === "unavailable" && form.key === key && !wasDiscarding) {
      return;
    }
    const draft = read.kind === "draft" ? read.values : initial;
    setForm({ key, values: toFormValues(draft, nextId) });
    // 開閉が変わったときだけ動かす。
  }, [open]);

  useEffect(() => {
    // 破棄と、閉じる承認の結果の後は、下書きを消してある。残っている古い入力を書き戻さない。
    if (discarding.current) return;
    writeStoredDraft(form.key, serializeApprovalDraft(values, initial));
    // 入力が変わったときだけ書く。
  }, [form]);

  // 下書きをすぐ消す。閉じる動きの途中で再読み込みされても、戻らないようにする。入力は、閉じる動きが終わるまで残す。
  const markDiscarding = () => {
    discarding.current = true;
    writeStoredDraft(key, null);
  };

  // 入力とエラーを、初めの値から始め直す。破棄の印も下ろすので、これ以降の入力は下書きに書かれる。
  const resetInputs = () => {
    discarding.current = false;
    setForm({ key, values: toFormValues(initial, nextId) });
    setErrors(NO_ERRORS);
  };

  // 閉じ終えてから、トーストを出す。閉じる動きの間は、後ろの画面が読み上げから外れていて、出しても届かないため。
  const flushNotice = () => {
    const notice = noticeAfterClose.current;
    noticeAfterClose.current = undefined;
    if (notice !== undefined) notifyError(notice);
  };

  const change = (
    next: (current: ApprovalFormValues) => ApprovalFormValues,
  ) => {
    setForm((current) => ({ ...current, values: next(current.values) }));
  };

  const save = async () => {
    // 承認の途中は、次の承認を受け付けない。閉じる動きの間も受け付けない。
    if (saveState.isSaving() || discarding.current) return;
    const submitted = values;
    const sessionOf = saveState.startSaving();
    // 保存中の状態を、閉じる動きの終わりか開き直しまで残すか。残した状態は useSaveState が下ろす。
    let holding = false;
    try {
      const result = await approve(
        snapshot.shown,
        toApprovalConfig(submitted),
        submitted.claudeMd,
      );
      if (
        result.ok ||
        result.reason === "stale" ||
        result.reason === "not_found"
      ) {
        const notice = result.ok
          ? undefined
          : preparationFailureMessage(result.reason);
        // 開き直されていたら、開き直した後の入力、下書き、開閉には触れない。知らせだけを出す。
        if (sessionOf() === "superseded") {
          holding = saveState.holdIfClosed();
          if (notice !== undefined) notifyError(notice);
          return;
        }
        holding = true;
        // 見せた案は、もう承認できない。下書きを消し、閉じる動きが終わったら入力を戻す。
        markDiscarding();
        noticeAfterClose.current = notice;
        // 開いていれば閉じる。閉じる動きの途中なら、その終わり(resetAfterClose)で戻す。閉じ終えていれば、ここで戻す。
        saveState.closeAfterSuccess(close, () => {
          resetInputs();
          flushNotice();
        });
        return;
      }
      // 閉じた後に届いた失敗は見せない。下書きは残る。エラーは、閉じる動きの終わりで消える。
      if (sessionOf() !== "current") {
        holding = saveState.holdIfClosed();
        return;
      }
      // 前のエラーは、結果が出てから一度に置き換える。先に消すと、文が消えて現れるちらつきになる。
      const next = approvalFailureErrors(result, submitted);
      setErrors(next);
      saveState.countFailure();
      // 待つ間に消した行の欄は選ばない。
      const field = firstApprovalErrorField(next, latestValues.current);
      if (field !== undefined) requestFocus(field);
    } finally {
      if (!holding) saveState.stopSaving();
    }
  };

  return {
    values,
    errors,
    failures: saveState.failures,
    session: saveState.session,
    changed: serializeApprovalDraft(values, initial) !== null,
    saving: saveState.saving,
    pending: saveState.pending,
    /** 欄の要素を、フォーカスを移す先として登録する ref を返す。並びの名前の欄は、その並びの「足す」にする。 */
    register: (field: ApprovalField) => (element: HTMLElement | null) => {
      if (element === null) elements.current.delete(field);
      else elements.current.set(field, element);
    },
    setSetupRun: (id: string, run: string) =>
      change((current) => ({
        ...current,
        setup: updateRow(current.setup, id, { run }),
      })),
    setCheck: (id: string, check: { name?: string; run?: string }) =>
      change((current) => ({
        ...current,
        checks: updateRow(current.checks, id, check),
      })),
    setPrTemplate: (prTemplate: string) =>
      change((current) => ({ ...current, prTemplate })),
    setClaudeMd: (claudeMd: boolean) =>
      change((current) => ({ ...current, claudeMd })),
    setPath: (id: string, path: string) =>
      change((current) => ({
        ...current,
        protectedPaths: updateRow(current.protectedPaths, id, { path }),
      })),
    addRow: (list: ApprovalList) => {
      const id = nextId();
      change((current) => {
        switch (list) {
          case "setup":
            return {
              ...current,
              setup: appendRow(current.setup, { id, run: "" }),
            };
          case "checks":
            return {
              ...current,
              checks: appendRow(current.checks, { id, name: "", run: "" }),
            };
          case "protectedPaths":
            return {
              ...current,
              protectedPaths: appendRow(current.protectedPaths, {
                id,
                path: "",
              }),
            };
        }
      });
      requestFocus(firstFieldOf(list, id));
    },
    removeRow: (list: ApprovalList, id: string) => {
      const target = rowAfterRemoval(values[list], id);
      change((current) => {
        switch (list) {
          case "setup":
            return { ...current, setup: withoutRow(current.setup, id) };
          case "checks":
            return { ...current, checks: withoutRow(current.checks, id) };
          case "protectedPaths":
            return {
              ...current,
              protectedPaths: withoutRow(current.protectedPaths, id),
            };
        }
      });
      requestFocus(target === null ? list : firstFieldOf(list, target));
    },
    save,
    // 承認の途中は何もしない。
    discard: () => {
      if (saveState.isSaving()) return;
      markDiscarding();
    },
    // 閉じる動きが終わった後に呼ぶ。破棄していたときは、入力もここで初めの値に戻す。
    resetAfterClose: () => {
      saveState.markCloseSettled();
      if (discarding.current) resetInputs();
      else setErrors(NO_ERRORS);
      flushNotice();
    },
  };
}
