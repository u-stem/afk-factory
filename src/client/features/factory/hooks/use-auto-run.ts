import { useRouter } from "@tanstack/react-router";
import { useState } from "react";

import { notifyError } from "@/client/components/toaster";
import { updateFactorySettings } from "@/client/features/factory/api/factory-api";

/**
 * 「自動で進める」の入と切を扱う。押したらすぐ見た目を変え、結果を待たない。
 *
 * 保存が成功したら、ルートの loader の読み直しを待つ。成功のトーストは出さない(スイッチの見た目が結果)。
 * 失敗したら、見た目を元に戻してエラーのトーストを出す。
 * loader の値が変わったら、見た目もそれに合わせる。ほかの場所で切り替えたときと、読み直しで状態が変わったときのため。
 *
 * @param enabled ルートの loader が読んだ、今の設定。
 * @returns 見た目の入切(`checked`)と、変える関数(`setChecked`)。`setChecked` は、保存と読み直しが終わると解決する。
 */
export function useAutoRun(enabled: boolean): {
  checked: boolean;
  setChecked: (next: boolean) => Promise<void>;
} {
  const router = useRouter();
  const [checked, setCheckedState] = useState(enabled);
  const [loaded, setLoaded] = useState(enabled);

  // loader の値が変わったら合わせる。描画中に前の値と比べて直す(React が勧める、エフェクトを使わない書き方)。
  if (loaded !== enabled) {
    setLoaded(enabled);
    setCheckedState(enabled);
  }

  const setChecked = async (next: boolean) => {
    setCheckedState(next);
    const result = await updateFactorySettings({ autoRun: next });
    if (!result.ok) {
      setCheckedState(!next);
      notifyError(
        "自動で進めるを切り替えられませんでした。もう一度お試しください。",
      );
      return;
    }
    await router.invalidate().catch(() => undefined);
  };

  return { checked, setChecked };
}
