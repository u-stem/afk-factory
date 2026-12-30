import type { FactorySettings } from "@/client/features/factory/api/factory-api";

/** 「Docker を使う作業の数」の値。 */
export type ParallelDockerRunsChoice = FactorySettings["parallelDockerRuns"];

// 値の一覧。サーバーの一覧(`PARALLEL_DOCKER_RUNS`)と同じ並びである。層の向きで import できないので、テストが突き合わせる。
// サーバーの応答の型にない値は、型検査が断る。
const VALUES = [1, 2] as const satisfies readonly ParallelDockerRunsChoice[];

/** 「Docker を使う作業の数」の選択肢。この並びで出す。 */
export const PARALLEL_DOCKER_RUNS_OPTIONS: readonly {
  readonly value: ParallelDockerRunsChoice;
  readonly label: string;
}[] = VALUES.map((value) => ({ value, label: `${value}件` }));

/**
 * 選択欄が返した文字列を、選択肢の値にする。
 *
 * @param raw 選択欄が返した文字列。
 * @returns 選択肢の値。どれでもなければ undefined。
 */
export function parseParallelDockerRuns(
  raw: string,
): ParallelDockerRunsChoice | undefined {
  return PARALLEL_DOCKER_RUNS_OPTIONS.find(
    (option) => String(option.value) === raw,
  )?.value;
}
