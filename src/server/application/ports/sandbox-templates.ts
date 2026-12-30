import type { SandboxOutcome } from "@/server/application/ports/run-sandbox";

/** 用意したひな形の名前。用意できなければ、その理由。 */
type SandboxTemplateOutcome =
  | { readonly ok: true; readonly template: string }
  | Extract<SandboxOutcome, { readonly ok: false }>;

/** 実行に要る道具を入れた、VM のひな形を用意する。 */
export interface SandboxTemplates {
  /**
   * 今の作り方のひな形を用意する。
   *
   * あれば、そのまま使う。なければ作るので、1分ほどかかる。作った後に、前の作り方のひな形を消す。
   * 作る間にもう一度呼ぶと、同じ結果を待つ。
   * 作る間だけ使う VM は、作り終えたら消す。サーバーの強制終了などで残ったものは、1時間たてば、次に呼んだときに消す。
   *
   * @returns VM を作るときに渡す名前(`SandboxSpec` の `template`)。
   */
  prepare(): Promise<SandboxTemplateOutcome>;
  /** 作ったひな形を、すべて消す。作っている途中なら、終わるのを待つ。使っている VM は、動き続ける。 */
  removeAll(): Promise<SandboxOutcome>;
}
