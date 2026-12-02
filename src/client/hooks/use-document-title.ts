import { useEffect } from "react";

import { rememberScreenTitle } from "@/client/hooks/use-back-target";
import { formatDocumentTitle } from "@/client/lib/document-title";

/**
 * 画面が表示されている間、タブのタイトルを設定する。
 *
 * 画面の名前は、次の画面の「戻る」の名前にも使う(`rememberScreenTitle`)。
 * TanStack の HeadContent は使わない。index.html の固定の `<title>` と重なると、どちらが効くかが確実でないため。
 *
 * @param pageTitle 画面の名前。
 */
export function useDocumentTitle(pageTitle: string) {
  useEffect(() => {
    document.title = formatDocumentTitle(pageTitle);
    rememberScreenTitle(pageTitle);
  }, [pageTitle]);
}
