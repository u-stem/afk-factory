import { useId, useState } from "react";

import { DesignRow } from "@/client/features/work-items/components/design-view";
import type { DesignView } from "@/shared/design-text";

/**
 * 実行の回の中身に置く、設計の行。開閉の状態だけを持つ。
 *
 * 見た目は、`DesignRow` が決める。開閉の状態は、保存しない。回の中身を畳むと、決め直す。
 *
 * @param props `design` は、実行の設計。
 */
export function RunDesign({ design }: { design: DesignView }) {
  const bodyId = useId();
  const [open, setOpen] = useState(false);
  return (
    <DesignRow
      design={design}
      bodyId={bodyId}
      open={open}
      onToggle={() => setOpen((current) => !current)}
    />
  );
}
