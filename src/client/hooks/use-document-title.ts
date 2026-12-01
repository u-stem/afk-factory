import { useEffect } from "react";
import { formatDocumentTitle } from "@/client/lib/document-title";

/**
 * 画面が表示されている間、タブのタイトルを設定する。
 *
 * TanStack の HeadContent は使わない。index.html の固定の `<title>` と重なると、どちらが効くかが確実でないため。
 *
 * @param pageTitle 画面の名前。省くとアプリの名前だけにする。
 */
export function useDocumentTitle(pageTitle?: string) {
  useEffect(() => {
    document.title = formatDocumentTitle(pageTitle);
  }, [pageTitle]);
}
