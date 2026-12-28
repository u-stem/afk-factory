import type { SavedFilter } from "@/server/domain/saved-filter";
import type { WorkFilter } from "@/server/domain/work-filter";

/** 名前を付けて保存したフィルターの保存先。 */
export interface SavedFilterStore {
  /** 保存した順に、すべて返す。条件を読めないものは除く。 */
  list(): readonly SavedFilter[];
  /**
   * 1つ足す。
   *
   * @returns 同じ名前のフィルターがあれば、足さずに `name_taken`。
   */
  add(
    filter: SavedFilter & { readonly createdAt: Date },
  ): "added" | "name_taken";
  /**
   * 名前か条件を変える。省いたものは、変えない。
   *
   * @returns ないものには `not_found`。ほかのフィルターと同じ名前になるなら、変えずに `name_taken`。
   */
  update(
    id: string,
    changes: {
      readonly name?: string | undefined;
      readonly filter?: WorkFilter | undefined;
    },
  ): "updated" | "not_found" | "name_taken";
  /**
   * 1つ消す。
   *
   * @returns なければ false。
   */
  remove(id: string): boolean;
}
