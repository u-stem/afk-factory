import type { PackageLookup } from "@/server/domain/added-dependencies";
import type { PackageRecord } from "@/server/domain/package-record";

/**
 * npm のレジストリで、パッケージが公開されているかを調べる port。
 *
 * エージェントが足した依存を、PR を作る前に確かめるためと、PR のレビューに、版を変えた依存の事実を渡すために使う。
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
   * @param signal 打ち切る合図。確かめ全体の期限と、実行を止める合図を束ねたもの。合図が出たら、問い合わせをやめて `unknown` を返す。
   * @returns 調べた結果。
   */
  lookup(
    name: string,
    range: string,
    signal: AbortSignal,
  ): Promise<PackageLookup>;
  /**
   * 1つのパッケージの記録から、範囲ごとの版と、最新の版の中身を読む。投げない。
   *
   * 問い合わせ先、送る見出し、上限、失敗の分け方は、`lookup` と同じである。
   * 範囲ごとに、範囲が名指しした版があればその版、なければ、範囲に合う、いちばん新しい版を選ぶ。
   *
   * @param name レジストリのパッケージ名。`isRegistryPackageName` を通したもの。
   * @param ranges 宣言した範囲か、dist-tag の名前。
   * @param signal 打ち切る合図。`lookup` と同じ。
   * @returns 読んだ結果。`versions` は `ranges` と同じ順。
   */
  readRecord(
    name: string,
    ranges: readonly string[],
    signal: AbortSignal,
  ): Promise<PackageRecord>;
};
