import type { ShownPreparation } from "@/server/domain/repository-preparation";

/**
 * 人が、画面が見せたリポジトリの準備の試みに対して行う操作の結果。
 *
 * プロダクトかリポジトリの行がなければ `not_found` にする。
 * 見せた試みか版が今のものと違うか、操作できない状態なら `stale` にする。
 */
export type PreparationActionResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" | "stale" };

/** 人が、画面が見せたリポジトリの準備の試みに対して行う操作(作り直す、やめる、確かめの中止)のユースケース。 */
export type PreparationAction = (
  productId: string,
  repositoryId: string,
  shown: ShownPreparation,
) => PreparationActionResult;
