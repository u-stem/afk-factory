import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { notifyError } from "@/client/components/toaster";
import { updateFactorySettings } from "@/client/features/factory/api/factory-api";
import { settleAutoRun } from "@/client/features/factory/lib/auto-run-settlement";

/** 「自動進行」の見た目の入切と、変える関数。 */
export type AutoRun = {
  readonly checked: boolean;
  readonly setChecked: (next: boolean) => Promise<void>;
};

/**
 * 「自動進行」の入と切を扱う。押したらすぐ見た目を変え、結果を待たない。
 *
 * アプリの枠で1回だけ呼び、サイドバーの行とコマンドパレットの両方へ渡す。見た目の元を1つにするため。
 * 保存が成功したら、ルートの loader の読み直しを待つ。成功のトーストは出さない(スイッチの見た目が結果)。
 * 失敗したら、最後に保存できた値へ見た目を戻して、エラーのトーストを出す。
 * 続けて押して保存が重なったときは、最後に押した分の結果だけで、見た目を戻すかを決める(`settleAutoRun`)。
 * 前に押した分も、保存できたら読み直す。
 * loader の値が変わったら、見た目もそれに合わせる。ほかの場所で切り替えたときと、読み直しで状態が変わったときのため。
 *
 * @param enabled ルートの loader が読んだ、今の設定。
 * @returns 見た目の入切(`checked`)と、変える関数(`setChecked`)。`setChecked` は、保存と読み直しが終わると解決する。
 */
export function useAutoRun(enabled: boolean): AutoRun {
  const router = useRouter();
  const [checked, setCheckedState] = useState(enabled);
  const [loaded, setLoaded] = useState(enabled);
  // 最後に押した分の番号と、最後に保存できた値。
  const lastRequest = useRef(0);
  const saved = useRef(enabled);

  // loader の値が変わったら合わせる。描画中に前の値と比べて直す(React が勧める、エフェクトを使わない書き方)。
  if (loaded !== enabled) {
    setLoaded(enabled);
    setCheckedState(enabled);
  }
  useEffect(() => {
    saved.current = enabled;
  }, [enabled]);

  const setChecked = async (next: boolean) => {
    lastRequest.current += 1;
    const request = lastRequest.current;
    setCheckedState(next);
    const result = await updateFactorySettings({ autoRun: next });
    if (result.ok) saved.current = next;
    const settlement = settleAutoRun(
      result.ok,
      request === lastRequest.current,
    );
    if (settlement === "revert") {
      setCheckedState(saved.current);
      notifyError(
        "自動進行を切り替えられませんでした。もう一度お試しください。",
      );
    }
    if (settlement === "reload") {
      await router.invalidate().catch(() => undefined);
    }
  };

  return { checked, setChecked };
}
