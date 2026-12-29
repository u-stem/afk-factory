import { useEffect } from "react";

import { offerHandover } from "@/client/features/phones/api/phone-handover-api";
import { deviceNameOf } from "@/client/lib/phone-entry";

// 引き継ぐ先が、この後でできうるか。Android では、足したアプリがブラウザと同じ保存を使うので、引き継ぎが要らない。
function mayBeAdded(): boolean {
  return (
    deviceNameOf(navigator).startsWith("iP") &&
    !matchMedia("(display-mode: standalone)").matches
  );
}

/**
 * iPhone と iPad のブラウザで画面を見るたびに、登録を、ホーム画面に足すアプリへ引き継げるようにする。アプリの枠で1回だけ呼ぶ。
 *
 * 開いたままのタブに戻ったときも、用意し直す。引き継げる長さ(`PHONE_HANDOVER_MS`)を過ぎていることがあるためである。
 * 要らない所では用意しない。鍵を cookie で持つ所を、少なくするためである。
 *
 * @param onPhone デバイスの画面か。Mac の画面では、何もしない。
 */
export function useOfferHandover(onPhone: boolean): void {
  useEffect(() => {
    if (!onPhone || !mayBeAdded()) return undefined;
    const offer = () => {
      if (document.visibilityState === "visible") void offerHandover();
    };
    offer();
    document.addEventListener("visibilitychange", offer);
    return () => document.removeEventListener("visibilitychange", offer);
  }, [onPhone]);
}
