import { type ReactNode, useId, useState } from "react";

import { DisclosedListView } from "@/client/features/work-items/components/disclosed-list-view";

/**
 * 件数などの文の後ろに、パスの一覧を開くボタンを置き、押すと一覧を開く。
 *
 * 初めは閉じている。開いたかは、画面を読み直しても残さない。
 * 長い一覧で、押す操作の「続ける」が下に押し下げられないようにするため。
 *
 * @param lead 先頭の行に出す文。
 * @param children 開いたときに出す一覧。
 */
export function DisclosedList({
  lead,
  children,
}: {
  lead: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  return (
    <DisclosedListView
      lead={lead}
      open={open}
      bodyId={bodyId}
      onToggle={() => setOpen((value) => !value)}
    >
      {children}
    </DisclosedListView>
  );
}
