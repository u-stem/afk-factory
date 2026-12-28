import { useEffect, useRef, useState } from "react";

import { notifyError } from "@/client/components/toaster";
import { fetchWorkItem } from "@/client/features/work-items/api/work-items-api";
import {
  type AuditDefectSource,
  defectCauseOf,
  defectTextOf,
  type ProductFinding,
} from "@/client/features/work-items/lib/audit-finding-defect";
import { usePendingDelay } from "@/client/hooks/use-pending-delay";
import { useSeededAddDialog } from "@/client/hooks/use-seeded-add-dialog";
import { focusMainHeading } from "@/client/lib/main-content";

const ORIGIN_FAILURE_TEXT =
  "元のタスクを読み込めませんでした。もう一度お試しください。";

// 元のタスクを読んでいる途中か。すべての指摘で1つだけ持つ。
// 指摘ごとに持つと、2つの指摘を続けて押したときに、後から届いた入力が、開いているダイアログの入力を、黙って替える。
// 状態は描画まで反映されないので、モジュールの変数で見る。
let inFlight = false;

/**
 * 監査の指摘の「不具合のタスクを足す」を押したときの流れ。元のタスクを読んでから、足すダイアログを開く。
 *
 * 元のタスクは、原因のタスクの欄に出すタイトルと、原因にできる種別かを知るために読む。
 * 読み込みの途中に、もう一度押しても、ほかの指摘を押しても、要求は1つだけ送る。
 * 読めなかったら(元のタスクが消えたときを含む)、ダイアログを開かず、エラーのトーストで知らせる。
 * 読み込みの途中に、ボタンが外れていたら(画面やタブを移ったなど)、開かない。
 * 足しても、指摘に印は残さない。同じ指摘から、もう一度足せる。
 *
 * @param source 足せる監査の値(`auditDefectSourceOf`)。
 * @param finding 指摘(`productFindingOf`)。
 * @param findingNumber 調査内容の中の、何件目の指摘か。1 から。
 * @returns `loading` は、読んでいる途中か。`pending` は、読み込みが少し続いたか。`start` は、押したときに呼ぶ。
 */
export function useAddDefectFromFinding(
  source: AuditDefectSource,
  finding: ProductFinding,
  findingNumber: number,
) {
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
      const origin = await fetchWorkItem(source.originId).catch(
        () => undefined,
      );
      if (!mounted.current) return;
      if (origin === undefined) {
        notifyError(ORIGIN_FAILURE_TEXT);
        return;
      }
      openWith({
        from: "audit_finding",
        ...defectTextOf(source.auditNumber, findingNumber, finding),
        auditNumber: source.auditNumber,
        cause: defectCauseOf(origin),
        productId: source.productId,
        repository: source.repository,
        returnFocus: focusMainHeading,
      });
    } finally {
      inFlight = false;
      if (mounted.current) setLoading(false);
    }
  };

  return { loading, pending, start };
}
