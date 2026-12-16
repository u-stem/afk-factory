import type { PackageLookup } from "@/server/domain/added-dependencies";

/**
 * npm のレジストリで、パッケージが公開されているかを調べる port。
 *
 * エージェントが足した依存を、PR を作る前に確かめるために使う。
 */
export type PackageRegistry = {
  /**
   * 1つのパッケージを調べる。投げない。
   *
   * レジストリが「ない」と答えたら `missing`、答えを読めなかったら `unknown`(理由つき)を返す。
   * 時間切れ、つながらない、想定外の状態、読めない本文、大きすぎる本文は、すべて `unknown` である。
   * リポジトリの `.npmrc` は読まず、資格情報は送らない。
   *
   * @param name レジストリのパッケージ名。`isRegistryPackageName` を通したもの。
   * @param range 宣言した範囲か、dist-tag の名前。範囲に合う、いちばん新しい版を探す。
   * @returns 調べた結果。
   */
  lookup(name: string, range: string): Promise<PackageLookup>;
};
