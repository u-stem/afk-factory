import { useMemo } from "react";

import { Outline, type OutlineItem } from "@/client/components/outline";
import { OutlineDisclosure } from "@/client/components/outline-disclosure";
import type { DocHeading } from "@/client/features/docs/lib/doc-text";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { useScrollSpy } from "@/client/hooks/use-scroll-spy";
import { scrollToHeading } from "@/client/lib/scroll-to-heading";

/**
 * ページの中の見出しの目次。押すと見出しへ移り、今読んでいる見出しに印を付ける。
 *
 * 今読んでいる見出しの状態は、スクロールのたびに変わる。本文まで描き直さないよう、ここだけが持つ。
 *
 * @param variant `side` は広い幅の右の列、`inline` は狭い幅の、題の下に置く閉じた目次。
 */
export function DocOutline({
  headings,
  variant,
}: {
  headings: readonly DocHeading[];
  variant: "side" | "inline";
}) {
  const items = useMemo(
    () =>
      headings.map((heading): OutlineItem => ({
        id: heading.id,
        level: heading.level === 2 ? 1 : 2,
        label: heading.text,
      })),
    [headings],
  );
  const { current, select } = useScrollSpy(items.map((item) => item.id));
  const reduceMotion = usePrefersReducedMotion();
  const onSelect = (id: string) => {
    if (scrollToHeading(id, !reduceMotion)) select(id);
  };
  const Shape = variant === "side" ? Outline : OutlineDisclosure;
  return <Shape items={items} current={current} onSelect={onSelect} />;
}
