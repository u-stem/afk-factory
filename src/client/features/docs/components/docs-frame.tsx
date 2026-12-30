import type { ReactNode } from "react";

import { HeaderBack } from "@/client/components/page";
import {
  DocNav,
  DocNavSelect,
} from "@/client/features/docs/components/doc-nav";
import { useMenuFrame } from "@/client/hooks/use-menu-frame";

/**
 * ドキュメントの画面の枠。左にページの一覧を置き、右に開いているページ(`children`)を描く。
 *
 * ページを移っても残るよう、ページの親のルートが描く。一覧の中の目次を、高さごと出入りさせるため。
 * 3つの列(一覧、本文、目次)が並ぶので、ほかの画面の枠(`Page`)より広く取る。
 * 本文の幅が足りなくなる所から、まず目次を一覧の中へ入れ、次に一覧を選択欄へ、目次を題の下へ畳む。
 *
 * @param current 開いているページの、URL の名前。
 */
export function DocsFrame({
  current,
  children,
}: {
  current: string | undefined;
  children: ReactNode;
}) {
  const { back, pinsHeader } = useMenuFrame();
  return (
    <div className="@container mx-auto w-full max-w-[80rem] px-5 pt-2 pb-16 md:px-12">
      {back !== undefined && (
        <HeaderBack back={back} pinsHeader={pinsHeader === true} />
      )}
      {/* 一覧の列は、いちばん長い題が1行に収まる幅にする。 */}
      <div className="@3xl:grid @3xl:grid-cols-[12.75rem_minmax(0,1fr)] @3xl:gap-x-12">
        <DocNavSelect current={current} className="mb-8 @3xl:hidden" />
        <div className="hidden @3xl:block">
          {/* 文字の左端を、上の帯の左端にそろえる。地は、その分だけ左へはみ出す。 */}
          <DocNav
            current={current}
            className="sticky top-6 -ml-2.5 max-h-[calc(100svh-3rem)] overflow-y-auto pb-6"
          />
        </div>
        {children}
      </div>
    </div>
  );
}
