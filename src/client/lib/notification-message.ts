import { z } from "zod";

const navigateSchema = z.object({
  type: z.literal("navigate"),
  url: z.string(),
});

/**
 * 移り先を、このアプリのパスにする。このアプリのオリジンの外へ出るものは、すべて拒む。
 *
 * 文字列の形を調べずに、オリジンを基にして解いて、オリジンが同じかを確かめる。
 * `/\evil.test` や、タブや改行を挟んだ `/\t/evil.test` は、先頭を調べるだけでは通るが、ブラウザは別のサイトとして解くため。
 * サービスワーカー(`src/client/pwa/sw.ts`)も、同じ規則を持つ。ファイルを1つにして配るので、import できず、写してある。
 * 揃っていることは、`pwa-routes.medium.test.ts` が、同じ入力の表で確かめる。
 *
 * @param raw 移り先。パスか、絶対 URL。
 * @param origin このアプリのオリジン(`location.origin`)。
 * @returns 解いた後の、パスと検索とハッシュ。オリジンが違うか、解けなければ null。
 */
export function sameOriginPath(raw: string, origin: string): string | null {
  try {
    const resolved = new URL(raw, origin);
    return resolved.origin === origin
      ? `${resolved.pathname}${resolved.search}${resolved.hash}`
      : null;
  } catch {
    return null;
  }
}

/**
 * サービスワーカーから届いた、画面を移す知らせを読む。
 *
 * 知らせは、通知を押したときに、サービスワーカー(`src/client/pwa/sw.ts`)が開いているページへ送る。
 * 形は `{ type: "navigate", url: "/items/..." }`。サービスワーカーは同じ形を直に書くので、揃っていることは、`pwa-routes.medium.test.ts` が確かめる。
 *
 * @param data `message` イベントの `data`。
 * @param origin このアプリのオリジン。
 * @returns 移る先のパス(`sameOriginPath`)。画面を移す知らせでないか、このアプリの中でなければ null。
 */
export function parseNavigateMessage(
  data: unknown,
  origin: string,
): string | null {
  const parsed = navigateSchema.safeParse(data);
  return parsed.success ? sameOriginPath(parsed.data.url, origin) : null;
}
