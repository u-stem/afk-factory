import { useState } from "react";

import type { ProposalSectionView } from "@/client/features/proposals/lib/proposal-sections";

type SectionId = ProposalSectionView["id"];

// 初めの姿から、人が開閉を変えた区切り。詳細と行き来するたびに、初めの姿へ戻さない。モジュールに持つので、読み込み直すと忘れる。
let toggledSections: ReadonlySet<SectionId> = new Set();

/**
 * 提案の一覧の、区切りの開閉を扱う。
 *
 * @returns `isOpen` は、区切りの行が見えているか。`toggle` は、区切りを開閉する。
 */
export function useToggledSections() {
  const [toggled, setToggled] = useState(toggledSections);
  const toggle = (id: SectionId) => {
    const next = new Set(toggled);
    if (!next.delete(id)) next.add(id);
    toggledSections = next;
    setToggled(next);
  };
  return {
    isOpen: ({ id, startsOpen }: ProposalSectionView) =>
      toggled.has(id) !== startsOpen,
    toggle,
  };
}
