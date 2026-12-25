/** サーバーが起動して、まだ動いている子のプロセスを数える。 */
export interface ChildProcesses {
  /**
   * 今動いている、作業の子のプロセスの数。スリープの防止のように、動き続けるだけの子は数えない。
   *
   * 実行の流れが持たない子も数える。登録の前の確かめとパターンの判断とアシスタントのエージェント、ログインを読む claude、git、gh、betterleaks、setup と checks と mutation と recording と定期の確認のコマンドである。
   * 子の間の隙間は数えない。見張りの回や判断の途中を見るのは、`InFlightWork` である。
   */
  activeCount(): number;
}
