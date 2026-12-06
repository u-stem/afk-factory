import { z } from "zod";

// このアプリの中のパス。`//` で始まるものは、別のサイトを指すので除く。
const navigateSchema = z.object({
  type: z.literal("navigate"),
  url: z.string().regex(/^\/(?!\/)/),
});

/**
 * サービスワーカーから届いた、画面を移す知らせを読む。
 *
 * 知らせは、通知を押したときに、サービスワーカー(`src/client/pwa/sw.ts`)が開いているページへ送る。
 * 形は `{ type: "navigate", url: "/items/..." }`。サービスワーカーは同じ形を直に書くので、揃っていることは、`pwa-routes.medium.test.ts` が確かめる。
 *
 * @param data `message` イベントの `data`。
 * @returns 移る先のパス。画面を移す知らせでないか、このアプリの中のパスでなければ null。
 */
export function parseNavigateMessage(data: unknown): string | null {
  const parsed = navigateSchema.safeParse(data);
  return parsed.success ? parsed.data.url : null;
}
