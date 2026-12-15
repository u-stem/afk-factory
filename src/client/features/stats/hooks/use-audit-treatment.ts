import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { notifyError, notifyUndoable } from "@/client/components/toaster";
import { updateAuditTreatment } from "@/client/features/stats/api/audit-api";
import {
  dismissedText,
  TREATMENT_FAILURE_TEXT,
} from "@/client/features/stats/lib/audit-view";
import type { AuditProposalTreatment } from "@/shared/api-types";

/** 案の扱いの、見た目と、変える関数。 */
export type AuditTreatmentState = {
  /** 今の見た目の扱い。選んだ扱いへ、結果を待たずに替わる。 */
  readonly value: AuditProposalTreatment;
  /** 扱いを変える。保存と読み直しが終わると解決する。 */
  readonly choose: (next: AuditProposalTreatment) => Promise<void>;
};

// 扱いを保存し、成功したら loader の読み直しを待つ。保存できたかを返す。
async function save(
  number: number,
  treatment: AuditProposalTreatment,
  reload: () => Promise<void>,
): Promise<boolean> {
  const result = await updateAuditTreatment(number, treatment);
  if (!result.ok) return false;
  await reload();
  return true;
}

/**
 * 監査の改善の案1つの扱いを扱う。選んだらすぐ見た目を変え、結果を待たない。
 *
 * 保存の扱いは、設定の選択肢(`useFactoryChoice`)と同じである。
 * 成功したら、ルートの loader の読み直しを待つ。成功のトーストは出さない(選択欄の見た目が結果)。
 * 失敗したら、最後に保存できた値へ見た目を戻して、エラーのトーストを出す。
 * 続けて選んで保存が重なったときは、最後に選んだ分の結果だけで、見た目を戻すかを決める。
 * loader の値が変わったら、見た目もそれに合わせる。ほかの場所で変えたときと、読み直しで変わったときのため。
 *
 * 見送ったときだけは、読み直しの後に、「元に戻す」を持つトーストを出す。
 * 見送った案は、一覧から畳んだ区画へ移り、行が消えるので、移ったことと戻す入口を、行の外で伝える。
 * 「元に戻す」は、見送る前の扱いに戻す。行は、もう画面にない。
 *
 * @param number 案の番号。
 * @param current ルートの loader が読んだ、今の扱い。
 * @returns 見た目の扱いと、変える関数。
 */
export function useAuditTreatment(
  number: number,
  current: AuditProposalTreatment,
): AuditTreatmentState {
  const router = useRouter();
  const [value, setValue] = useState(current);
  const [loaded, setLoaded] = useState(current);
  // 最後に選んだ分の番号と、最後に保存できた値。
  const lastRequest = useRef(0);
  const saved = useRef(current);

  // loader の値が変わったら合わせる。描画中に前の値と比べて直す(React が勧める、エフェクトを使わない書き方)。
  if (loaded !== current) {
    setLoaded(current);
    setValue(current);
  }
  useEffect(() => {
    saved.current = current;
  }, [current]);

  const reload = () => router.invalidate().catch(() => undefined);

  const choose = async (next: AuditProposalTreatment) => {
    const previous = saved.current;
    lastRequest.current += 1;
    const request = lastRequest.current;
    setValue(next);
    if (await save(number, next, reload)) {
      saved.current = next;
      if (next === "dismissed") {
        notifyUndoable(dismissedText(number), () => {
          void save(number, previous, reload).then((ok) => {
            if (!ok) notifyError(TREATMENT_FAILURE_TEXT);
          });
        });
      }
      return;
    }
    if (request === lastRequest.current) {
      setValue(saved.current);
      notifyError(TREATMENT_FAILURE_TEXT);
    }
  };

  return { value, choose };
}
