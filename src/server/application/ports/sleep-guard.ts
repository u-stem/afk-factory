/**
 * スリープを防ぐ理由。
 *
 * `working` は、実行が進んでいるあいだ。電池で動いていても防ぐ。
 * `waiting` は、人の手を借りずに着手が再開するのを待つあいだ。電源につながっているときだけ防ぐ。
 */
export type AwakeMode = "working" | "waiting";

/** Mac がアイドルでスリープするのを防ぐ。 */
export interface SleepGuard {
  /**
   * スリープを防ぐ状態を、`mode` に合わせる。
   *
   * 例外は投げない。同じ `mode` で、防ぐ仕組みが生きていれば、何もしない。
   * `mode` が変わったら、前の仕組みを止めて、新しく起動する。`null` なら止める。
   * 防ぐ仕組みが自分で終わっていたり、起動できなかったりしたときは、次の呼び出しでもう一度起動を試す。
   *
   * @param mode 防ぎたい理由。防がないときは null。
   */
  hold(mode: AwakeMode | null): void;

  /**
   * 今、実際に効いている理由を返す。
   *
   * @returns 防ぐ仕組みが動いていれば、その理由。起動できなかったとき(`caffeinate` がない OS など)と、自分で終わったときは null。
   */
  held(): AwakeMode | null;
}
