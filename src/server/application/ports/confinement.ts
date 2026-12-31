import type { GitIdentity } from "@/server/domain/git-identity";
import type { ConfinedPaths } from "@/server/domain/run-place";

/** リポジトリのコマンドを、利用者の認証とホームに届かない囲いの中で動かす仕組み。 */
export interface Confinement {
  /**
   * コマンドの専用のホームを用意し、囲いが効くことを、実際に動かして確かめる。
   *
   * ホームは、もう用意してあれば、そのまま使う。続きの実行が、`setup` の入れた道具を使うため。
   * 囲いの決まりは、macOS の更新で効かなくなりうる。効かないまま動かさないよう、実行ごとに確かめる。
   *
   * @param paths コマンドが使う場所。作業のフォルダは、もうあること。
   * @param author コミットの作者。ホームの git の設定に書く。
   * @returns 効いていれば undefined。効いていなければ、その理由。
   */
  prepare(
    paths: ConfinedPaths,
    author: GitIdentity,
  ): Promise<string | undefined>;
}
