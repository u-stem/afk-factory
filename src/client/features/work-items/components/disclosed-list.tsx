import { type ReactNode, useId, useState } from "react";

import { DisclosedListView } from "@/client/features/work-items/components/disclosed-list-view";

/**
 * 件数などの文の後ろに、パスの一覧を開くボタンを置き、押すと一覧を開く。
 *
 * 初めは閉じている。開いたかは、画面を読み直しても残さない。
 * 長い一覧で、押す操作の「続ける」が下に押し下げられないようにするため。
 *
 * @param lead 先頭の行に出す文。
 * @param labelId 何の一覧かを言う要素の `id`。ボタンの名前に足し、同じ画面の同じ名前のボタンを、読み上げが聞き分けられるようにする。
 * @param children 開いたときに出す一覧。
 */
export function DisclosedList({
  lead,
  labelId,
  children,
}: {
  lead: ReactNode;
  labelId: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  return (
    <DisclosedListView
      lead={lead}
      open={open}
      bodyId={bodyId}
      labelId={labelId}
      onToggle={() => setOpen((value) => !value)}
    >
      {children}
    </DisclosedListView>
  );
}
