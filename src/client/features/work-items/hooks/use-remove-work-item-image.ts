import { useRouter } from "@tanstack/react-router";
import { type RefObject, useCallback } from "react";

import { notifyRetryableError } from "@/client/components/toaster";
import { removeWorkItemImage } from "@/client/features/work-items/api/work-items-api";
import { imageName } from "@/client/features/work-items/lib/work-item-images";
import { focusMainHeading, isFocusLost } from "@/client/lib/main-content";

/**
 * 作業項目に付けた画像を外す操作を返す。
 *
 * 外したら読み直す。画像が消えて行き場を失ったフォーカスは、同じ場所に来た画像か、最後の画像へ移す。画像がなくなれば、本文の見出しへ移す。
 * もう外してあったとき(`not_found`)も、外せたときと同じに扱う。
 *
 * @param itemId 作業項目の ID。
 * @param list 画像の並び。フォーカスを移す先のボタンを、この中から探す。
 * @returns 画像の ID と、0 からの並び順を受け取り、外す関数。
 */
export function useRemoveWorkItemImage(
  itemId: string,
  list: RefObject<HTMLUListElement | null>,
) {
  const router = useRouter();
  return useCallback(
    async function remove(imageId: string, index: number): Promise<void> {
      const result = await removeWorkItemImage(itemId, imageId);
      if (!result.ok && result.reason !== "not_found") {
        notifyRetryableError(
          `${imageName(index)}を外せませんでした。もう一度お試しください。`,
          () => void remove(imageId, index),
        );
        return;
      }
      // 読み直しに失敗しても、画像は外れている。
      await router.invalidate().catch(() => undefined);
      requestAnimationFrame(() => {
        if (!isFocusLost(document.activeElement)) return;
        // 読めなかった画像の枠は、ボタンを2つ持つので、ボタンの順ではなく、画像の順で探す。
        const entries = Array.from(list.current?.children ?? []);
        const entry = entries[index] ?? entries.at(-1);
        // 読み込み中の枠は、ボタンを持たない。
        const next =
          entry?.querySelector("button") ??
          list.current?.querySelector("button") ??
          null;
        if (next === null) focusMainHeading();
        else next.focus({ preventScroll: true });
      });
    },
    [router, itemId, list],
  );
}
