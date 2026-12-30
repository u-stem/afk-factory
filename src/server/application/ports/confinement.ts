/** リポジトリのコマンドを、利用者の認証とホームに届かない囲いの中で動かす仕組み。 */
export interface Confinement {
  /**
   * 囲いが効くことを、実際に動かして確かめる。
   *
   * 囲いの決まりは、macOS の更新で効かなくなりうる。効かないまま動かさないよう、実行ごとに確かめる。
   *
   * @param folder コマンドを動かす実行の場所の絶対パス。
   * @param folders 読み書きしてよいフォルダの絶対パス。`folder` も含む。
   * @returns 効いていれば undefined。効いていなければ、その理由。
   */
  check(
    folder: string,
    folders: readonly string[],
  ): Promise<string | undefined>;
}
