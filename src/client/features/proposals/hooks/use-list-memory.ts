import { useEffect, useMemo, useState } from "react";

import { arrivalPaths } from "@/client/features/proposals/lib/proposal-arrival";
import type {
  ProposalSectionId,
  ProposalSectionView,
} from "@/client/features/proposals/lib/proposal-sections";

// 一覧を離れる前の姿。開いた区切りと、見えていた行の詳細のパスである。
// 詳細と行き来しながら続けて決める画面なので、戻るたびに畳み直さない。モジュールに持つので、読み込み直すと忘れる。
let openedSections: ReadonlySet<ProposalSectionId> = new Set();
let shownPaths: readonly string[] = [];

/**
 * 提案の一覧の、畳んだ区切りの開閉と、詳細から戻ったときにフォーカスを受ける行を扱う。
 *
 * @param sections 一覧の区切り。
 * @returns `isOpen` は、区切りの行が見えているか。`toggle` は、畳んだ区切りを開閉する。
 *   `arrivals` は、今見えている行ごとの、どの詳細から戻ったときにフォーカスを受けるか(`arrivalPaths`)。
 */
export function useListMemory(sections: readonly ProposalSectionView[]) {
  const [opened, setOpened] = useState(openedSections);
  // 一覧に着いたときの、前の姿。着いた後の描き直しで変えない。フォーカスを移すのは、着いた描画の後であるため。
  const [before] = useState(shownPaths);
  const isOpen = ({ id, folds }: ProposalSectionView) =>
    !folds || opened.has(id);
  const now = sections
    .filter(isOpen)
    .flatMap(({ rows }) => rows.map(({ path }) => path));
  const key = now.join(" ");
  useEffect(() => {
    shownPaths = key === "" ? [] : key.split(" ");
  }, [key]);
  const toggle = (id: ProposalSectionId) => {
    const next = new Set(opened);
    if (!next.delete(id)) next.add(id);
    openedSections = next;
    setOpened(next);
  };
  const arrivals = useMemo(
    () => arrivalPaths(before, key === "" ? [] : key.split(" ")),
    [before, key],
  );
  return { isOpen, toggle, arrivals };
}
