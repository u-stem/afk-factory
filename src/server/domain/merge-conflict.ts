/**
 * ファクトリーが、エージェントに解消させられる衝突の種類。
 *
 * - `content`: 同じファイルの同じ所を、両側が変えた(add/add も含む)
 * - `modify/delete`: 片側が変え、片側が消した
 * - `rename/delete`: 片側が名前を変え、片側が消した
 * - `rename/rename`: 両側が、同じファイルを別の名前に変えた
 *
 * これ以外の衝突(バイナリ、サブモジュール、mode、ディレクトリとファイル、
 * 知らない種類)は、解消させずに断る。
 */
export const SUPPORTED_CONFLICT_KINDS = [
  "content",
  "modify/delete",
  "rename/delete",
  "rename/rename",
] as const;

/** 解消させられる衝突の種類(`SUPPORTED_CONFLICT_KINDS`)。 */
export type MergeConflictKind = (typeof SUPPORTED_CONFLICT_KINDS)[number];

/**
 * マージの1件の衝突。
 *
 * `paths` は、git が衝突に結んだパス。リポジトリが決めた名前なので、信頼しないデータとして扱う。
 * 名前の変更を含む衝突は、新しい名前と古い名前など、複数のパスを持つ。
 */
export type MergeConflict = {
  readonly kind: MergeConflictKind;
  readonly paths: readonly string[];
};
