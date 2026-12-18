import type { Clock } from "@/server/application/ports/clock";
import { type Hold, holdActive, holdFor } from "@/server/domain/factory-hold";

/**
 * 新しい作業の開始を止める印(hold)の置き場。メモリにだけ持つ。
 *
 * サーバーを起こし直すと消える。更新で起こし直したサーバーは、新しい版なので、止める理由がもうないため。
 * 期限は時計から決める。期限が来れば、何の呼び出しも要らずに、止めていない状態に戻る。
 */
export type FactoryHold = {
  /** 今、止めているか。期限が過ぎていれば false。 */
  active(): boolean;
  /** 止めている期限(UTC のミリ秒)。止めていないか、期限が過ぎていれば null。 */
  untilMs(): number | null;
  /**
   * 今から `seconds` 秒の間、止める。すでに止めていれば、期限を今から `seconds` 秒後に置き直す。
   *
   * @param seconds 止める長さ(秒)。範囲の確かめは、呼ぶ側が済ませている。
   * @returns 止める期限(UTC のミリ秒)。
   */
  set(seconds: number): number;
  /** 止めるのをやめる。止めていなくても、何も起きない。 */
  clear(): void;
};

/**
 * 止めていない状態の `FactoryHold` を作る。
 *
 * @param deps `clock` は期限の判断に使う時計。
 * @returns サーバーに1つだけ作り、着手、判断、ファクトリーの状態、止める操作に同じものを渡す。
 */
export function createFactoryHold(deps: {
  readonly clock: Clock;
}): FactoryHold {
  let hold: Hold | null = null;
  return {
    active: () => holdActive(hold, deps.clock.now().getTime()),
    untilMs: () =>
      hold !== null && holdActive(hold, deps.clock.now().getTime())
        ? hold.untilMs
        : null,
    set(seconds) {
      hold = holdFor(deps.clock.now().getTime(), seconds);
      return hold.untilMs;
    },
    clear() {
      hold = null;
    },
  };
}
