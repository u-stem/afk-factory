import { tmpdir } from "node:os";

/**
 * 道具を、この端末につないだまま動かして、終わりを待つ。
 *
 * 入出力は、端末のままである。`sudo` のパスワードも、道具の出す文も、利用者と道具が直にやり取りする。
 * 作業のフォルダは、一時フォルダにする。打ったフォルダにある設定を、道具に読ませないためである。
 * 時間の上限は置かない。利用者がブラウザでログインするのを待つ道具があるため。Ctrl-C は、道具にも届く。
 *
 * @param command 道具の名前か絶対パスと、引数。シェルは通さない。
 * @param env 道具に渡す環境変数のすべて。名前は、この `PATH` から探す。
 * @returns 終了コード。起動できなければ undefined。
 */
export async function runAttached(
  command: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
): Promise<number | undefined> {
  try {
    const child = Bun.spawn([...command], {
      cwd: tmpdir(),
      env: { ...env },
      stdio: ["inherit", "inherit", "inherit"],
    });
    return await child.exited;
  } catch {
    return undefined;
  }
}
