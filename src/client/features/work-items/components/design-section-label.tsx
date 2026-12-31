import type { ReactNode } from "react";

/**
 * 設計の中と、図解の中の、節の名前。文字を小さく、薄くして、本文と見分ける。
 *
 * @param props `prominent` は、図解と並べて出す節か。図解の部品の見出しと同じ大きさの見出しにする。
 */
export function DesignSectionLabel({
  prominent = false,
  children,
}: {
  prominent?: boolean;
  children: ReactNode;
}) {
  return prominent ? (
    <h3 className="text-sm font-medium">{children}</h3>
  ) : (
    <p className="text-xs text-muted-foreground">{children}</p>
  );
}
