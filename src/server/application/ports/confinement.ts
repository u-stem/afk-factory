import type { ConfinedPaths } from "@/server/domain/run-place";

/** リポジトリのコマンドを、利用者の認証とホームに届かない囲いの中で動かす仕組み。 */
export interface Confinement {
  /**
   * 囲いが効くことを、実際に動かして確かめる。
   *
   * 囲いの決まりは、macOS の更新で効かなくなりうる。効かないまま動かさないよう、実行ごとに確かめる。
   *
   * @param paths コマンドが使う場所。作業のフォルダは、もうあること。
   * @returns 効いていれば undefined。効いていなければ、その理由。
   */
  check(paths: ConfinedPaths): Promise<string | undefined>;
}
