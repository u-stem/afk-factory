import type { FactorySettings } from "@/client/features/factory/api/factory-api";

/** 「同じリポジトリで書く数」の値。 */
export type ParallelWritesChoice = FactorySettings["parallelWrites"];

// 値の一覧。サーバーの一覧(`PARALLEL_WRITES`)と同じ並びである。層の向きで import できないので、テストが突き合わせる。
// サーバーの応答の型にない値は、型検査が断る。
const VALUES = [1, 2] as const satisfies readonly ParallelWritesChoice[];

/** 「同じリポジトリで書く数」の選択肢。この並びで出す。 */
export const PARALLEL_WRITES_OPTIONS: readonly {
  readonly value: ParallelWritesChoice;
  readonly label: string;
}[] = VALUES.map((value) => ({ value, label: `${value}件` }));

/**
 * 選択欄が返した文字列を、選択肢の値にする。
 *
 * @param raw 選択欄が返した文字列。
 * @returns 選択肢の値。どれでもなければ undefined。
 */
export function parseParallelWrites(
  raw: string,
): ParallelWritesChoice | undefined {
  return PARALLEL_WRITES_OPTIONS.find((option) => String(option.value) === raw)
    ?.value;
}
