import type { GithubOwner } from "@/server/domain/github-owner";

/**
 * GitHub の owner の保存先。
 *
 * 名前は、大文字小文字を区別せずに一意である。重複と上限は、保存先が書き込みと同じトランザクションで見つけ、結果の値で返す。
 */
export interface GithubOwnerRepository {
  /** 登録した owner を、登録した時刻の順に返す。同じ時刻なら ID の順にする。 */
  list(): GithubOwner[];

  /**
   * owner を足す。
   *
   * すでに `limit` 件あれば、書かずに `limit_reached` を返す。
   * 大文字小文字を区別せずに同じ名前があれば、書かずに `already_registered` を返す。
   */
  add(
    owner: GithubOwner,
    limit: number,
  ): "added" | "already_registered" | "limit_reached";

  /** owner の行を消す。消したら true、なければ false を返す。 */
  remove(id: string): boolean;
}
