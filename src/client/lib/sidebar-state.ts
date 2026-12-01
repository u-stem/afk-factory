// shadcn/ui のサイドバーは開閉をこの cookie に保存するが、読み戻すのはサーバーの前提である。
// この SPA ではクライアントで読む。components/ui/sidebar.tsx と同じ名前にする。
const SIDEBAR_COOKIE_NAME = "sidebar_state";

/**
 * サイドバーを開いた状態で始めるかを返す。
 *
 * @param cookie `document.cookie` の文字列。
 * @returns 保存が無ければ true。
 */
export function readSidebarOpen(cookie: string): boolean {
  const saved = cookie
    .split(";")
    .map((pair) => pair.trim().split("="))
    .find(([name]) => name === SIDEBAR_COOKIE_NAME);
  return saved?.[1] !== "false";
}
