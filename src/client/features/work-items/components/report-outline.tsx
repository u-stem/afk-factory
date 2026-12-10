import { memo, useCallback, useMemo } from "react";

import { Outline } from "@/client/components/outline";
import { OutlineDisclosure } from "@/client/components/outline-disclosure";
import { outlineItemsOf } from "@/client/features/work-items/components/report-outline-items";
import {
  type OutlineEntry,
  sameOutline,
} from "@/client/features/work-items/lib/report-outline";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { useScrollSpy } from "@/client/hooks/use-scroll-spy";
import { scrollToHeading } from "@/client/lib/scroll-to-heading";

type Props = {
  /** 目次の項目(`reportOutlineOf`)。 */
  readonly entries: readonly OutlineEntry[];
  /** `side`: 広い幅の右の欄に置く目次。`inline`: 狭い幅の、タブの下に置く閉じた目次。 */
  readonly variant: "side" | "inline";
  readonly className?: string | undefined;
};

function sameOutlineProps(before: Props, after: Props): boolean {
  return (
    before.variant === after.variant &&
    before.className === after.className &&
    sameOutline(before.entries, after.entries)
  );
}

/**
 * 報告の目次。押すと、その見出しへ移り、今読んでいる項目に印を付ける。
 *
 * 今読んでいる見出しの状態(`useScrollSpy`)は、ここだけが持つ。スクロールのたびに変わる状態を、画面の上に置くと、報告の全文まで描き直すため。
 * 項目の中身が同じ間は、描き直さない(`sameOutline`)。
 * 右の欄の目次と、狭い幅の目次は、別々に持つ。画面に出るのは、幅に合う片方だけである。
 * 項目を押したら、見出しへ移る。移れたら、印をすぐ移す。動きを減らす設定では、すぐ着く。
 */
export const ReportOutline = memo(function ReportOutline({
  entries,
  variant,
  className,
}: Props) {
  const items = useMemo(() => outlineItemsOf(entries), [entries]);
  const spy = useScrollSpy(entries.map((entry) => entry.id));
  const reduceMotion = usePrefersReducedMotion();
  const { select } = spy;
  const onSelect = useCallback(
    (id: string) => {
      if (scrollToHeading(id, !reduceMotion)) select(id);
    },
    [reduceMotion, select],
  );
  return variant === "side" ? (
    <Outline
      className={className}
      items={items}
      current={spy.current}
      onSelect={onSelect}
    />
  ) : (
    <OutlineDisclosure
      items={items}
      current={spy.current}
      onSelect={onSelect}
    />
  );
}, sameOutlineProps);
