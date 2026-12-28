import type { AccentId } from "@/client/lib/accent";

/**
 * 選ばれたアクセント色に合わせて指し直す、ページのリンク。
 *
 * どちらも、アプリとして足したときのアイコンを決める。`apple-touch-icon` は、iOS のホーム画面が使う。
 * 最初のリンクは、index.html のスクリプトが、同じ一覧で足す。揃っていることは pwa-routes.medium.test.ts が確かめる。
 */
export const ACCENT_LINKS = [
  { rel: "manifest", path: "/manifest.webmanifest" },
  { rel: "apple-touch-icon", path: "/apple-touch-icon.png" },
] as const;

/**
 * アイコンの画像か manifest の、その色のものを指す URL を作る。配る側は `pwa-routes.ts` である。
 *
 * @param path 画像か manifest のパス。
 * @param accent アクセント色。
 */
export function inAccent(path: string, accent: AccentId): string {
  return `${path}?accent=${accent}`;
}
