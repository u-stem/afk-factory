import type { FactoryHold } from "@/server/application/factory-hold";

export type ClearFactoryHold = () => void;

/**
 * 新しい作業の開始を止めるのをやめるユースケースを作る。
 *
 * 止めていなくても、何も起きない。
 * やめた直後に着手の確かめを流す。待っていた作業が、期限を待たずに、通常の仕組みで始まるため。
 *
 * @param deps `hold` は止める印の置き場。`onMayStart` はやめた後に呼ぶ。着手の確かめを急がせる。
 * @returns 止めるのをやめる関数。
 */
export function createClearFactoryHold(deps: {
  readonly hold: Pick<FactoryHold, "clear">;
  readonly onMayStart: () => void;
}): ClearFactoryHold {
  return () => {
    deps.hold.clear();
    deps.onMayStart();
  };
}
