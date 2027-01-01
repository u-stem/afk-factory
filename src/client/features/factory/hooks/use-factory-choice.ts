import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { notifyError } from "@/client/components/toaster";
import {
  type FactorySettings,
  updateFactorySettings,
} from "@/client/features/factory/api/factory-api";
import { settleSwitch } from "@/client/features/factory/lib/switch-settlement";

/** 選んだ値の、見た目と、変える関数。 */
export type FactoryChoiceState<Choice extends string | number> = {
  /** 今の見た目の値。選んだ値へ、結果を待たずに替わる。 */
  readonly value: Choice;
  /** 値を変える。保存と読み直しが終わると解決する。 */
  readonly setValue: (next: Choice) => Promise<void>;
};

/**
 * ファクトリーの設定の選択肢(「レビューの投稿方法」「同時に進める数」「同じリポジトリで書く数」「Docker を使う作業の数」「中止した作業を残す期間」「更新の間隔」)を扱う。選んだらすぐ見た目を変え、結果を待たない。
 *
 * 保存の扱いは、入切の `useFactorySwitch` と同じである。
 * 成功したら、ルートの loader の読み直しを待つ。失敗したら、最後に保存できた値へ見た目を戻して、エラーのトーストを出す。
 * 続けて選んで保存が重なったときは、最後に選んだ分の結果だけで、見た目を戻すかを決める(`settleSwitch`)。
 * loader の値が変わったら、見た目もそれに合わせる。
 *
 * @param current ルートの loader が読んだ、今の値。
 * @param failureMessage 保存に失敗したときに、トーストで知らせる文。
 * @param toChange 選んだ値を、設定への変更にする関数。項目の名前を動的なキーにすると型が崩れるので、呼ぶ側が作る。
 * @returns 見た目の値と、変える関数。
 */
export function useFactoryChoice<Choice extends string | number>(
  current: Choice,
  failureMessage: string,
  toChange: (next: Choice) => Partial<FactorySettings>,
): FactoryChoiceState<Choice> {
  const router = useRouter();
  const [value, setValueState] = useState(current);
  const [loaded, setLoaded] = useState(current);
  const lastRequest = useRef(0);
  const saved = useRef(current);

  // loader の値が変わったら合わせる。描画中に前の値と比べて直す(React が勧める、エフェクトを使わない書き方)。
  if (loaded !== current) {
    setLoaded(current);
    setValueState(current);
  }
  useEffect(() => {
    saved.current = current;
  }, [current]);

  const setValue = async (next: Choice) => {
    lastRequest.current += 1;
    const request = lastRequest.current;
    setValueState(next);
    const result = await updateFactorySettings(toChange(next));
    if (result.ok) saved.current = next;
    const settlement = settleSwitch(result.ok, request === lastRequest.current);
    if (settlement === "revert") {
      setValueState(saved.current);
      notifyError(failureMessage);
    }
    if (settlement === "reload") {
      await router.invalidate().catch(() => undefined);
    }
  };

  return { value, setValue };
}
