import type { FactoryHold } from "@/server/application/factory-hold";

export type SetFactoryHold = (seconds: number) => number;

/**
 * 新しい作業の開始を、更新の準備のために止めるユースケースを作る。
 *
 * 期限は今から `seconds` 秒後で、すでに止めていれば、期限を置き直す。
 * 止めた直後に着手の確かめを流す。画面に、止めていることが、次の間隔を待たずに出るため。
 *
 * @param deps `hold` は止める印の置き場。`onMayStart` は止めた後に呼ぶ。着手の確かめを急がせる。
 * @returns 止める長さ(秒)を受けて止め、止める期限(UTC のミリ秒)を返す関数。範囲の確かめは、呼ぶ側が済ませている。
 */
export function createSetFactoryHold(deps: {
  readonly hold: Pick<FactoryHold, "set">;
  readonly onMayStart: () => void;
}): SetFactoryHold {
  return (seconds) => {
    const untilMs = deps.hold.set(seconds);
    deps.onMayStart();
    return untilMs;
  };
}
