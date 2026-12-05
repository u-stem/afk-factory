import type { useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import {
  createSettingsArrival,
  type SettingsArrival,
} from "@/client/features/products/lib/settings-arrival";

// 次にそのプロダクトの設定の画面に着いたときに、フォーカスを受ける欄の印。画面が、着いたときに1度だけ読む。
const arrival = createSettingsArrival();

/**
 * プロダクトの設定の画面へ移り、着いた画面で `field` の欄にフォーカスを受けさせる。
 *
 * 欄は、印(`data-arrival-focus`)を付けて、枠に移させる(use-focus-on-navigation.ts)。画面は、移った直後に自分でフォーカスを動かさないため。
 * 移れなかったときは、印を残さない。後で別の道からその画面を開いたときに、欄へ移さないため。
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
  arrival.mark(productId, field);
  await router
    .navigate({ to: "/products/$id/settings", params: { id: productId } })
    .catch(() => undefined);
  // 移れたときは、画面が最初の描画で印を読み、エフェクトで忘れる(useSettingsArrival)。
  arrival.forgetUnlessOn(productId, router.state.location.pathname);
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
  const [field] = useState(() => arrival.fieldFor(productId));
  useEffect(() => {
    if (field !== undefined) arrival.forget(productId);
  }, [field, productId]);
  return field;
}
