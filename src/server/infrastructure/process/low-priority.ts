// エージェントと、setup と checks と mutation と recording と定期の確認のコマンドに足す nice の値。サーバーの値に足される。
// 重い処理(テスト全体など)が CPU を使い切っても、利用者の前面のアプリが先に動くよう、優先度を下げる。
// 10 は `nice` の既定の値で、ほかに動くものがなければ、速さは変わらない。
// IO は絞らない。`taskpolicy -b` のように IO まで絞ると、エージェントが遅くなりすぎるため。
// サーバー自身は下げない。画面と API の応答を遅くしないため。
const LOW_PRIORITY_NICE = 10;

// 優先度を下げて起動する道具。macOS に必ずある。
const NICE_PATH = "/usr/bin/nice";

/**
 * コマンドを、低い優先度で起動する引数の並びに包む。
 *
 * `nice` は、自分を指定のコマンドに置き換える(exec)ので、起動した子の pid とプロセスグループは、包む前と同じである。
 * nice の値は子孫に受け継がれるので、コマンドが起こすプロセス(テストのワーカーなど)も、同じ優先度で動く。
 *
 * @param argv 実行するコマンドのパスか名前と、その引数。
 * @returns `nice` を先頭にした、引数の並び。
 */
export function lowPriorityArgv(argv: readonly string[]): string[] {
  return [NICE_PATH, "-n", String(LOW_PRIORITY_NICE), ...argv];
}
