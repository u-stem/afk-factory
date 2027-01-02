import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { notifyError } from "@/client/components/toaster";
import { updateFactorySettings } from "@/client/features/factory/api/factory-api";
import {
  adoptsLoaded,
  applyChanges,
  choiceChanges,
  type LaunchChoices,
} from "@/client/features/factory/lib/launch-choice";
import { settleSwitch } from "@/client/features/factory/lib/switch-settlement";

const FAILURE_MESSAGE =
  "モデルか effort を変えられませんでした。もう一度試してください。";

/** 起動のモデルと effort の、見た目と、変える関数。 */
export type LaunchChoicesState = {
  /** 今の見た目の7つの設定。選んだ値へ、結果を待たずに替わる。 */
  readonly choices: LaunchChoices;
  /** 選んだ値を保存する。保存と読み直しが終わると解決する。選択肢にない文字は、何もしない。 */
  readonly choose: (key: keyof LaunchChoices, raw: string) => Promise<void>;
};

/**
 * 起動のモデルと effort の7つの設定を扱う。選んだらすぐ見た目を変え、結果を待たない。
 *
 * 保存の扱いは、選択の `useFactoryChoice` と同じである。
 * 成功したら、ルートの loader の読み直しを待つ。失敗したら、最後に保存できた値へ見た目を戻して、エラーのトーストを出す。
 * 続けて選んで保存が重なったときは、最後に選んだ分の結果だけで、見た目を戻すかを決める(`settleSwitch`)。
 * 保存が飛んでいる間は、loader の新しい値を取り込まない。取り込むと、選んだ値が、保存の前の値へ一度戻って見える(`adoptsLoaded`)。
 * 7つを1つの状態として持つ。基本を「指定しない」に戻すか、別の CLI のモデルに替えると、合わない上書きも同じ変更で空になり(`choiceChanges`)、見た目も一度に替わる。
 *
 * @param current ルートの loader が読んだ、今の7つの設定。
 * @returns 見た目の7つの設定と、選ぶ関数。
 */
export function useLaunchChoices(current: LaunchChoices): LaunchChoicesState {
  const router = useRouter();
  const [choices, setChoices] = useState(current);
  const [loaded, setLoaded] = useState(current);
  const [inFlight, setInFlight] = useState(0);
  const lastRequest = useRef(0);
  const saved = useRef(current);

  // loader の値が変わったら合わせる。描画中に前の値と比べて直す(React が勧める、エフェクトを使わない書き方)。
  if (adoptsLoaded(loaded, current, inFlight)) {
    setLoaded(current);
    setChoices(current);
  }
  useEffect(() => {
    saved.current = current;
  }, [current]);

  const choose = async (key: keyof LaunchChoices, raw: string) => {
    const changes = choiceChanges(choices, key, raw);
    if (changes === undefined) return;
    lastRequest.current += 1;
    const request = lastRequest.current;
    setChoices(applyChanges(choices, changes));
    setInFlight((count) => count + 1);
    try {
      const result = await updateFactorySettings(changes);
      if (result.ok) saved.current = applyChanges(saved.current, changes);
      const settlement = settleSwitch(
        result.ok,
        request === lastRequest.current,
      );
      if (settlement === "revert") {
        setChoices(saved.current);
        notifyError(FAILURE_MESSAGE);
      }
      if (settlement === "reload") {
        await router.invalidate().catch(() => undefined);
      }
    } finally {
      setInFlight((count) => count - 1);
    }
  };

  return { choices, choose };
}
