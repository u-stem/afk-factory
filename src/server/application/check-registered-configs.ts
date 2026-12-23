import type { ProductRepository } from "@/server/application/ports/product-repository";
import type {
  ConfigRound,
  RepositoryConfigs,
} from "@/server/application/repository-configs";
import {
  isSameRepository,
  type StoredRepository,
} from "@/server/domain/repository-identity";

/** 登録したすべてのリポジトリの、設定のファイルを確かめる。 */
export type CheckRegisteredConfigs = (round: ConfigRound) => Promise<void>;

/**
 * 登録したすべてのリポジトリの設定のファイルを、着手の確かめの回の中で読むものを作る。
 *
 * 読んだ結果は、設定のファイルの確かめの記憶(`RepositoryConfigs`)に残る。
 * 画面の行が「設定のファイルがありません」と言うことと、追加のダイアログが種別を絞ることと、追加と編集のダイアログが録画の欄を出すかを決めることは、この記憶だけを読む。
 * 「ある」と分かっているリポジトリは取り込まない。作業項目の着手の直前に、取り込み直す。
 * 取り込む間隔は、記憶が持つ(`BLOCKED_RECHECK_MS`)。
 *
 * @param deps 登録したリポジトリの保存先と、設定のファイルの確かめの記憶。
 * @returns 回(`ConfigRound`)を受け取り、登録したリポジトリを順に確かめる関数。
 */
export function createCheckRegisteredConfigs(deps: {
  readonly products: Pick<ProductRepository, "listRegisteredRepositories">;
  readonly configs: Pick<RepositoryConfigs, "last">;
}): CheckRegisteredConfigs {
  return async (round) => {
    // 同じリポジトリを2つのプロダクトに登録していても、1回だけ確かめる。改名の前の名前の行も、同じリポジトリとして数える。
    const distinct: StoredRepository[] = [];
    for (const row of deps.products.listRegisteredRepositories()) {
      if (!distinct.some((kept) => isSameRepository(kept, row))) {
        distinct.push(row);
      }
    }
    for (const { fullName } of distinct) {
      if (deps.configs.last(fullName)?.read.kind !== "present") {
        await round.check(fullName, { throttle: true });
      }
    }
  };
}
