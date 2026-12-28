import type { ReactNode } from "react";

import { cn } from "@/client/lib/utils";

/**
 * 印や場所など、短い事実を点で区切って並べる行。項目は、`MetaPart` で渡す。
 *
 * 幅が足りなければ、項目ごと次の行へ送る。狭い画面で、行が横へはみ出さないようにするため。
 * 点は、どの項目の頭にも置き、行の頭の点は、枠の外へ出して隠す。折り返した行の頭や終わりに、点だけが残らないようにするため。
 */
export function MetaLine({ children }: { children: ReactNode }) {
  return (
    <span className="block overflow-x-clip">
      <span className="-ml-4 flex flex-wrap">{children}</span>
    </span>
  );
}

/** `MetaLine` の1つの項目。頭に、項目の間の点を置く。読み上げでは「、」にする。 */
export function MetaPart({
  first = false,
  grow = false,
  children,
}: {
  first?: boolean;
  /** 残りの幅をすべて使うか。残りが場所の頭と行を読める幅(20文字)より狭ければ、次の行に送る。 */
  grow?: boolean;
  children: ReactNode;
}) {
  return (
    <span className={cn("flex min-w-0", grow && "grow basis-[20ch]")}>
      <span aria-hidden="true" className="w-4 shrink-0 text-center">
        ·
      </span>
      {!first && <span className="sr-only">、</span>}
      {children}
    </span>
  );
}
