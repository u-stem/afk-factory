/**
 * スリープを防ぐ理由。
 *
 * `working` は、実行か点検が進んでいるあいだ。電池で動いていても防ぐ。
 * `waiting` は、この Mac の前で誰かが何かをしなくても着手が再開するのを待つあいだ。電源につながっているときだけ防ぐ。
 */
export type AwakeMode = "working" | "waiting";

/** Mac がアイドルでスリープするのを防ぐ。 */
export interface SleepGuard {
  /**
   * スリープを防ぐ状態を、`mode` に合わせる。
   *
   * 例外は投げない。同じ `mode` で、防ぐ仕組みが生きていれば、何もしない。
   * `mode` が変わったら、新しく起動してから、前の仕組みを止める。`null` なら止める。
   * 防ぐ仕組みが自分で終わっていたり、起動できなかったりしたときは、次の呼び出しでもう一度起動を試す。
   *
   * @param mode 防ぎたい理由。防がないときは null。
   */
  hold(mode: AwakeMode | null): void;
}
