import { useEffect, useMemo, useState } from "react";

import { arrivalNumbers } from "@/client/features/proposals/lib/proposal-arrival";
import type {
  ProposalSectionId,
  ProposalSectionView,
} from "@/client/features/proposals/lib/proposal-sections";

// 一覧を離れる前の姿。開いた区切りと、見えていた案の番号である。
// 詳細と行き来しながら続けて決める画面なので、戻るたびに畳み直さない。モジュールに持つので、読み込み直すと忘れる。
let openedSections: ReadonlySet<ProposalSectionId> = new Set();
let shownNumbers: readonly number[] = [];

/**
 * 改善案の一覧の、畳んだ区切りの開閉と、詳細から戻ったときにフォーカスを受ける行を扱う。
 *
 * @param sections 一覧の区切り。
 * @returns `isOpen` は、区切りの行が見えているか。`toggle` は、畳んだ区切りを開閉する。
 *   `arrivals` は、今見えている案ごとの、どの案の詳細から戻ったときにフォーカスを受けるか(`arrivalNumbers`)。
 */
export function useListMemory(sections: readonly ProposalSectionView[]) {
  const [opened, setOpened] = useState(openedSections);
  // 一覧に着いたときの、前の姿。着いた後の描き直しで変えない。フォーカスを移すのは、着いた描画の後であるため。
  const [before] = useState(shownNumbers);
  const isOpen = ({ id, folds }: ProposalSectionView) =>
    !folds || opened.has(id);
  const now = sections
    .filter(isOpen)
    .flatMap(({ rows }) => rows.map(({ number }) => number));
  const key = now.join(" ");
  useEffect(() => {
    shownNumbers = key === "" ? [] : key.split(" ").map(Number);
  }, [key]);
  const toggle = (id: ProposalSectionId) => {
    const next = new Set(opened);
    if (!next.delete(id)) next.add(id);
    openedSections = next;
    setOpened(next);
  };
  const arrivals = useMemo(
    () => arrivalNumbers(before, key === "" ? [] : key.split(" ").map(Number)),
    [before, key],
  );
  return { isOpen, toggle, arrivals };
}
