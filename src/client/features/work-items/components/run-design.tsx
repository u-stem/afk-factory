import { useId, useState } from "react";

import { DesignRow } from "@/client/features/work-items/components/design-view";
import { approvedTextOf } from "@/client/features/work-items/lib/design-review";
import type { DesignView } from "@/shared/design-text";

/**
 * 実行の回の中身に置く、設計の行。開閉の状態だけを持つ。
 *
 * 見た目は、`DesignRow` が決める。開閉の状態は、保存しない。回の中身を畳むと、決め直す。
 * 人が承認した設計には、行に、承認した時刻を添える。
 *
 * @param props `design` は、実行の設計。`now` は、今の時刻(エポックからのミリ秒)。承認の日付を、今日なら省いて書くのに使う。
 */
export function RunDesign({
  design,
  now,
}: {
  design: DesignView;
  now: number;
}) {
  const bodyId = useId();
  const [open, setOpen] = useState(false);
  return (
    <DesignRow
      design={design}
      approvedText={approvedTextOf(design, now)}
      bodyId={bodyId}
      open={open}
      onToggle={() => setOpen((current) => !current)}
    />
  );
}
