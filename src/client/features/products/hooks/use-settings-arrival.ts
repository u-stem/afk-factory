import type { useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { isOnScreen } from "@/client/lib/arrival-focus";

/**
 * プロダクトの設定の画面に着いたときに、フォーカスを受ける欄。
 *
 * `name` は名前の欄(⌘K の「名前を変更」で移ってきたとき)、`repository` はリポジトリの登録の欄(作ったばかりのとき)。
 */
export type SettingsArrival = "name" | "repository";

// 次にそのプロダクトの設定の画面に着いたときに、フォーカスを受ける欄。画面が、着いたときに1度だけ読む。
let pending:
  { readonly productId: string; readonly field: SettingsArrival } | undefined;

// 覚えた欄を忘れる。画面へ移れなかったときと、画面が印を使ったときに呼ぶ。
// 覚えているのが別のプロダクトなら、忘れない。続けて作った後のプロダクトの印を、前の保存が消さないため。
function forgetSettingsArrival(productId: string): void {
  if (pending?.productId === productId) pending = undefined;
}

/**
 * プロダクトの設定の画面へ移り、着いた画面で `field` の欄にフォーカスを受けさせる。
 *
 * 欄は、印(`data-arrival-focus`)を付けて、枠に移させる(use-focus-on-navigation.ts)。画面は、移った直後に自分でフォーカスを動かさないため。
 * 移れなかったとき(失敗したか、待つ間に別の画面へ移されたとき)は、印を残さない。後で別の道からその画面を開いたときに、欄へ移さないため。
 *
 * @param router 移るのに使うルーター。
 * @param productId 移る先のプロダクトの ID。
 * @param field 着いたときに、フォーカスを受ける欄。
 * @returns 移り終えるか、移れなかったと決まったら解決する Promise。拒否はしない。
 */
export async function openProductSettings(
  router: ReturnType<typeof useRouter>,
  productId: string,
  field: SettingsArrival,
): Promise<void> {
  pending = { productId, field };
  await router
    .navigate({ to: "/products/$id/settings", params: { id: productId } })
    .catch(() => undefined);
  // 移れたときは、画面が最初の描画で印を読み、エフェクトで忘れる(useSettingsArrival)。
  if (
    !isOnScreen(
      router.state.location.pathname,
      `/products/${productId}/settings`,
    )
  ) {
    forgetSettingsArrival(productId);
  }
}

/**
 * プロダクトの設定の画面に着いたときに、フォーカスを受ける欄を返す。
 *
 * 描画の中では読むだけにし、忘れるのはエフェクトで行う。開発の StrictMode は、初期値の関数を2回呼ぶため。
 * 印は、最初に描いた部品だけが使う。後で同じプロダクトの画面を開いても、欄を返さない。
 *
 * @param productId 描いているプロダクトの ID。
 * @returns `openProductSettings` で、すぐこの画面へ移ってきたなら、その欄。ほかは undefined。部品が作り直されるまで変わらない。
 */
export function useSettingsArrival(
  productId: string,
): SettingsArrival | undefined {
  const [arrival] = useState(() =>
    pending?.productId === productId ? pending.field : undefined,
  );
  useEffect(() => {
    if (arrival !== undefined) forgetSettingsArrival(productId);
  }, [arrival, productId]);
  return arrival;
}
