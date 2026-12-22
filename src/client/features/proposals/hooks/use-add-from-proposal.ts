import { useEffect, useRef, useState } from "react";

import { notifyError } from "@/client/components/toaster";
import { fetchProposalDraft } from "@/client/features/proposals/api/proposals-api";
import {
  beginAddFromRow,
  takePendingMove,
} from "@/client/features/proposals/hooks/audit-focus-store";
import { moveFocusTo } from "@/client/features/proposals/hooks/use-audit-focus";
import { DRAFT_FAILURE_TEXT } from "@/client/features/proposals/lib/audit-view";
import { usePendingDelay } from "@/client/hooks/use-pending-delay";
import { useSeededAddDialog } from "@/client/hooks/use-seeded-add-dialog";
import { focusMainHeading } from "@/client/lib/main-content";

// ダイアログを閉じ終えたとき、押したボタンがもうなければ呼ぶ。足した項目で、行が畳んだ区画へ移ると、ボタンがなくなる。
// ダイアログが開いている間に、行が移っていれば、そのときに決めた移し先へ移す(`useAuditFocusAfterMove`)。
// 閉じた後に行が移ったときと、同じ移し先になる。行が移っていなければ、本文の見出しへ移す。
function finishAddFromRow(): void {
  const pending = takePendingMove();
  if (pending === undefined) {
    focusMainHeading();
    return;
  }
  moveFocusTo(pending, document);
}

// 下書きを読んでいる途中か。すべての行で1つだけ持つ。
// 行ごとに持つと、2つの行を続けて押したときに、後から届いた下書きが、開いているダイアログの入力と、結ぶ先の案を、黙って替える。
// 状態は描画まで反映されないので、モジュールの変数で見る。
let inFlight = false;

/** 案の行から、作業項目を足すダイアログを開く状態。 */
export type AddFromProposal = {
  /** 下書きを読んでいる途中か。押せない見た目と読み上げ(`aria-disabled`、`aria-busy`)にするのに使う。 */
  readonly loading: boolean;
  /** 下書きの読み込みが少し続いたか。速い読み込みで、回る印が一瞬だけ出ないように、遅らせて true にする。 */
  readonly pending: boolean;
  /** 押したときに呼ぶ。読んでいる間に呼んでも、何もしない。 */
  readonly start: () => Promise<void>;
};

/**
 * 案の行の「作業項目を足す」を押したときの流れ。サーバーに下書きを作らせてから、足すダイアログを開く。
 *
 * 下書きは、案のタイトルと、案を挙げた指摘から作った説明である。読み込みの間は、ボタンを押せない見た目にして、フォーカスは受けたまま残す。
 * 読み込みの途中に、もう一度押しても、ほかの行を押しても、要求は1つだけ送る。
 * 読めなかったら、ダイアログを開かず、エラーのトーストで知らせる。
 * 足すと、案は「作業項目にした案」の区画へ移り、押したボタンは行ごと消える。
 * ダイアログが閉じ終えたとき、押したボタンがもうなければ、行が区画を移るときと同じ移し先へ、フォーカスを移す(`finishAddFromRow`)。
 * ダイアログを閉じた後に行が移ったときも、同じ移し先になる。
 * 読み込みの途中に、行が外れていたら(画面を移ったなど)、開かない。
 *
 * @param number 案の番号。
 */
export function useAddFromProposal(number: number): AddFromProposal {
  const { openWith } = useSeededAddDialog();
  const [loading, setLoading] = useState(false);
  const pending = usePendingDelay(loading);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const start = async () => {
    if (inFlight) return;
    inFlight = true;
    setLoading(true);
    try {
      const draft = await fetchProposalDraft(number);
      if (!mounted.current) return;
      if (!draft.ok) {
        notifyError(DRAFT_FAILURE_TEXT);
        return;
      }
      beginAddFromRow(number);
      openWith({
        from: "proposal",
        title: draft.title,
        description: draft.description,
        auditProposal: number,
        returnFocus: finishAddFromRow,
      });
    } finally {
      inFlight = false;
      if (mounted.current) setLoading(false);
    }
  };

  return { loading, pending, start };
}
