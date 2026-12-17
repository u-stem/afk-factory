import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import {
  dismissToast,
  notifyError,
  notifySuccess,
  notifyUndoable,
} from "@/client/components/toaster";
import { updateAuditTreatment } from "@/client/features/proposals/api/proposals-api";
import {
  enqueueSave,
  knownTreatment,
  markFocusIntent,
  rememberToast,
  rememberTreatment,
  takeToast,
} from "@/client/features/proposals/hooks/audit-treatment-store";
import {
  mayOverwriteWithLoaded,
  settleSave,
  undoDismissTarget,
} from "@/client/features/proposals/lib/audit-treatment";
import {
  createdItemText,
  dismissedText,
  TREATMENT_FAILURE_TEXT,
} from "@/client/features/proposals/lib/audit-view";
import type { AuditProposalTreatment } from "@/shared/api-types";

/** 案の扱いの、見た目と、変える関数。 */
export type AuditTreatmentState = {
  /** 今の見た目の扱い。選んだ扱いへ、結果を待たずに替わる。 */
  readonly value: AuditProposalTreatment;
  /** 扱いを変える。保存と読み直しが終わると解決する。 */
  readonly choose: (next: AuditProposalTreatment) => Promise<void>;
  /** 保存か読み直しの途中か。サーバーが項目を作る間の、ボタンの出し方を決めるのに使う。 */
  readonly saving: boolean;
};

/**
 * 監査の改善の案1つの扱いを扱う。選んだらすぐ見た目を変え、結果を待たない。
 *
 * 保存の扱いは、設定の選択肢(`useFactoryChoice`)と同じである。判断は `lib/audit-treatment.ts` にある。
 * 成功したら、ルートの loader の読み直しを待つ。成功のトーストは出さない(選択欄の見た目が結果)。
 * 失敗したら、一覧を読み直し、見た目を読み直した値へ合わせて、エラーのトーストを出す。
 * サーバーが保存を終えた後で、応答を読めなかったときも、行にサーバーの今の扱いと、作った項目が出る。
 * 続けて選んだときは、同じ案への保存を順に送り、保存の途中の分が残る間は、読み直した値で見た目を上書きしない。
 *
 * 「対応する」にして、サーバーが作業項目を作ったときは、読み直しの後に、「開く」を持つトーストを出す。
 * 設定に行き先がなければ、作らない。
 *
 * 見送ったときだけは、読み直しの後に、「元に戻す」を持つトーストを出す。
 * 見送った案は、一覧から畳んだ区画へ移り、行が消えるので、移ったことと戻す入口を、行の外で伝える。
 * その案の扱いを新しく選んだら、前のトーストは閉じる。「元に戻す」は、いまも見送りのときだけ効く。
 *
 * @param number 案の番号。
 * @param current 画面の loader が読んだ、今の扱い。
 * @returns 見た目の扱いと、変える関数。
 */
export function useAuditTreatment(
  number: number,
  current: AuditProposalTreatment,
): AuditTreatmentState {
  const router = useRouter();
  const [value, setValue] = useState(current);
  // undefined は、読み直した値で見た目を合わせ直す印(失敗した保存の後)。
  const [loaded, setLoaded] = useState<AuditProposalTreatment | undefined>(
    current,
  );
  // 保存の途中の数と、最後に選んだ分の番号。
  const [pending, setPending] = useState(0);
  const lastRequest = useRef(0);

  // loader の値が変わったら合わせる。保存の途中の分が残る間は、合わせない。
  // 描画中に前の値と比べて直す(React が勧める、エフェクトを使わない書き方)。
  if (loaded !== current) {
    setLoaded(current);
    if (mayOverwriteWithLoaded(pending)) setValue(current);
  }
  useEffect(() => {
    if (mayOverwriteWithLoaded(pending)) rememberTreatment(number, current);
  }, [number, current, pending]);

  // 保存は成功しているので、読み直しの失敗は、画面の内容が古いだけである。操作の成功を伝える表示は、そのまま出す。
  // 古いことは、ファクトリーの知らせが伝える(docs/ui/principles.md の「画面のデータ」)。
  const reload = () => router.invalidate().catch(() => undefined);

  // 保存して、読み直す。保存は、同じ案の前の保存の後ろに並べる。
  // 失敗したときも読み直す。サーバーが保存を終えてから、応答を読めなかったときに、サーバーの今の扱いと、作った項目を、行に出すため。
  const save = async (treatment: AuditProposalTreatment) => {
    // 順に送る保存の中で受けた、サーバーが作った項目。クロージャの代入は、型の絞り込みに載らないので、箱に入れる。
    const outcome: { created?: { id: string; number: number } } = {};
    const saved = await enqueueSave(number, async () => {
      const result = await updateAuditTreatment(number, treatment);
      if (result.ok && result.workItem !== undefined) {
        outcome.created = result.workItem;
      }
      return result.ok;
    });
    if (saved) rememberTreatment(number, treatment);
    await reload();
    const { created } = outcome;
    if (saved && created !== undefined) {
      // 読み直しの後に出す。行がリンクに替わってから、作ったことを知らせる。
      notifySuccess(createdItemText(number, created.number), {
        label: "開く",
        onClick: () =>
          void router.navigate({
            to: "/items/$id",
            params: { id: created.id },
          }),
      });
    }
    return saved;
  };

  const choose = async (next: AuditProposalTreatment) => {
    const before = knownTreatment(number) ?? current;
    // 新しく選んだら、前に見送ったときのトーストは閉じる。古い「元に戻す」が、新しい選びを上書きしないため。
    const toast = takeToast(number);
    if (toast !== undefined) dismissToast(toast);
    markFocusIntent(number, Date.now());
    lastRequest.current += 1;
    const request = lastRequest.current;
    setValue(next);
    setPending((count) => count + 1);
    const saved = await save(next);
    setPending((count) => count - 1);
    const settlement = settleSave(saved, request === lastRequest.current);
    if (settlement === "revert") {
      // 見た目は、読み直した値に合わせ直す(上の、描画中の合わせ方)。サーバーが保存を終えていれば、その扱いになる。
      setLoaded(undefined);
      notifyError(TREATMENT_FAILURE_TEXT);
    }
    if (saved && next === "dismissed") {
      rememberToast(
        number,
        notifyUndoable(dismissedText(number), () => {
          const target = undoDismissTarget(knownTreatment(number), before);
          if (target === undefined) return;
          markFocusIntent(number, Date.now());
          void save(target).then((ok) => {
            if (!ok) notifyError(TREATMENT_FAILURE_TEXT);
          });
        }),
      );
    }
  };

  return { value, choose, saving: pending > 0 };
}
