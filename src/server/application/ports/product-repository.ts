import type {
  Product,
  ProductSummary,
  ProductValues,
} from "@/server/domain/product";
import type { NewRepository } from "@/server/domain/repository";

/** 一覧に並べるプロダクト。`repositories` は、リポジトリの正式な表記を、`findById` と同じ順に並べたもの。 */
export type ProductListItem = ProductSummary & {
  readonly repositories: readonly string[];
};

/**
 * プロダクトと、その下のリポジトリの保存先。
 *
 * 生きている(削除の印のない)プロダクトの中で、名前は一意である。
 * 名前のぶつかりと、同じプロダクトへの二重の登録は、保存先の一意の制約が見つけ、結果の値で返す。
 * 読み戻した行の値が正しくなければ、行の ID を付けた例外を投げる。黙って行を飛ばさない。
 */
export interface ProductRepository {
  /** プロダクトを追加する。生きているプロダクトと名前がぶつかれば、書かずに `name_taken` を返す。 */
  add(product: ProductValues): "added" | "name_taken";

  /** 生きているプロダクトを、作った順に返す。同じ時刻なら ID の順にする。 */
  list(): ProductListItem[];

  /** 生きているプロダクトを、リポジトリと、属する生きている作業項目の数と一緒に返す。なければ undefined を返す。 */
  findById(id: string): Product | undefined;

  /** 生きているプロダクトの名前と更新日時を書き換える。ほかの生きているプロダクトと名前がぶつかれば、書かずに `name_taken` を返す。 */
  rename(
    id: string,
    name: string,
    updatedAt: Date,
  ): "renamed" | "not_found" | "name_taken";

  /** 生きているプロダクトに、削除の印を付ける。付けたら true、ないか印が付いていれば false を返す。 */
  markDeleted(id: string, deletedAt: Date): boolean;

  /**
   * 削除の印を外す。印のないプロダクトも `restored` にする。
   *
   * 生きている別のプロダクトと名前がぶつかれば、外さずに `name_taken` を返す。
   */
  restore(id: string): "restored" | "not_found" | "name_taken";

  /** 削除の時刻(UTC のミリ秒)が `thresholdMs` 以前のプロダクトを、1つのトランザクションで完全に消す。属する作業項目(消したものも含む)を未定にし、リポジトリと一緒に消す。消したプロダクトの数を返す。 */
  purgeDeletedBefore(thresholdMs: number): number;

  /**
   * 生きているプロダクトに、リポジトリを足す。
   *
   * プロダクトが生きているかの確かめと書き込みは、1つのトランザクションで行う。
   * 同じプロダクトに同じ `fullName` があれば、書かずに `already_registered` を返す。
   */
  addRepository(
    repository: NewRepository,
  ): "added" | "product_not_found" | "already_registered";

  /** 生きているプロダクトから、そのプロダクトのリポジトリの行を消す。消したら true を返す。 */
  removeRepository(productId: string, repositoryId: string): boolean;
}
