import type { ReactNode } from "react";

import { cn } from "@/client/lib/utils";

// 黒丸。1つ上の段の文の左端に、4px の丸を、1行目(20px)の高さの中央に置く。文は丸の 5px 後ろから始める。
const BULLET =
  "relative before:absolute before:top-2 before:-left-[9px] before:size-1 before:rounded-full before:bg-muted-foreground";

/**
 * 黒丸を付けた並び。項目は `BulletItem` で置く。
 *
 * 黒丸の左端は、1つ上の段の文の左端に揃える(docs/ui/products.md の「帯」)。
 * 黒丸は、ブラウザの黒丸(`list-disc`)を使わずに描く。黒丸と文の間の空きが、ブラウザごとに違うため。
 * `nested` を付けると、入れ子の子の並びにする。項目の間を、上の段より詰める。
 */
export function BulletList({
  nested = false,
  children,
}: {
  nested?: boolean;
  children: ReactNode;
}) {
  return (
    <ul className={cn(nested ? "mt-1 space-y-1" : "space-y-1.5", "pl-[9px]")}>
      {children}
    </ul>
  );
}

/** 黒丸を付けた項目。折り返した行が、次の項目に見えないようにする。 */
export function BulletItem({ children }: { children: ReactNode }) {
  return <li className={BULLET}>{children}</li>;
}
