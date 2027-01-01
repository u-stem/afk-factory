import { useEffect, useEffectEvent, useMemo } from "react";

import {
  Outline,
  type OutlineItem,
  OutlineList,
} from "@/client/components/outline";
import { OutlineDisclosure } from "@/client/components/outline-disclosure";
import { WrappedText } from "@/client/components/wrapped-text";
import type { DocHeading } from "@/client/features/docs/lib/doc-text";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { useScrollSpy } from "@/client/hooks/use-scroll-spy";
import { scrollToHeading } from "@/client/lib/scroll-to-heading";

/**
 * ページの中の見出しの目次。押すと見出しへ移り、今読んでいる見出しに印を付ける。
 *
 * 今読んでいる見出しの状態は、スクロールのたびに変わる。本文まで描き直さないよう、ここだけが持つ。
 *
 * @param variant `side` は広い幅の右の列、`nested` は中くらいの幅の、ページの一覧の中、`inline` は狭い幅の、題の下に置く閉じた目次。
 * @param onCurrentChange 今読んでいる見出しの印が移った後に呼ぶ。
 */
export function DocOutline({
  headings,
  variant,
  onCurrentChange,
}: {
  headings: readonly DocHeading[];
  variant: "side" | "nested" | "inline";
  onCurrentChange?: () => void;
}) {
  const items = useMemo(
    () =>
      headings.map((heading): OutlineItem => ({
        id: heading.id,
        level: heading.level === 2 ? 1 : 2,
        label: <WrappedText text={heading.text} />,
      })),
    [headings],
  );
  const { current, select } = useScrollSpy(items.map((item) => item.id));
  const reduceMotion = usePrefersReducedMotion();
  const notify = useEffectEvent(() => onCurrentChange?.());
  useEffect(() => {
    if (current !== null) notify();
  }, [current]);
  const onSelect = (id: string) => {
    if (scrollToHeading(id, !reduceMotion)) select(id);
  };
  const outline = { items, current, onSelect };
  switch (variant) {
    case "side":
      return <Outline {...outline} />;
    case "nested":
      return <OutlineList {...outline} nested />;
    case "inline":
      return <OutlineDisclosure {...outline} />;
  }
}
