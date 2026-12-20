import { useEffect, useSyncExternalStore } from "react";

import { rememberScreenTitle } from "@/client/hooks/use-back-target";
import { awayPresence } from "@/client/lib/away-presence";
import { documentTitleOf } from "@/client/lib/document-title";

/**
 * 画面が表示されている間、タブのタイトルを設定する。
 *
 * 画面の名前は、次の画面の「戻る」の名前にも使う(`rememberScreenTitle`)。
 * 離席中の幕が出ている間は、画面の名前の代わりに「離席中」を出す(`documentTitleOf`)。幕の後ろで画面が移っても、変わらない。
 * TanStack の HeadContent は使わない。index.html の固定の `<title>` と重なると、どちらが効くかが確実でないため。
 *
 * @param pageTitle 画面の名前。
 */
export function useDocumentTitle(pageTitle: string) {
  const away = useSyncExternalStore(awayPresence.subscribe, awayPresence.get);
  useEffect(() => {
    document.title = documentTitleOf(pageTitle, away);
    rememberScreenTitle(pageTitle);
  }, [pageTitle, away]);
}
