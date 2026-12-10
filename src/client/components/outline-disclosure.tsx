import { useId, useState } from "react";

import type { OutlineProps } from "@/client/components/outline";
import { OutlineDisclosureView } from "@/client/components/outline-disclosure-view";

/**
 * 狭い幅で、タブの下に置く、閉じた目次。押すと、同じ並びが開く。
 *
 * 初めは閉じている。右の欄がなく、本文の前に長い並びを置くと、読み始めが遅れるため。
 * 項目を押しても閉じない。閉じると、見出しまでの距離が、高さの動きの間に変わるため。
 * 見た目は `OutlineDisclosureView` にある。ここは、開閉の状態だけを持つ。
 */
export function OutlineDisclosure(props: OutlineProps) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  return (
    <OutlineDisclosureView
      {...props}
      open={open}
      bodyId={bodyId}
      onToggle={() => setOpen((value) => !value)}
    />
  );
}
