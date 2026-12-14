import type { SettingChangeRepository } from "@/server/application/ports/setting-change-repository";
import type { MetricsPeriod } from "@/server/domain/metrics";
import type { SettingChangeRecord } from "@/server/domain/setting-change";

/** 設定の履歴を読む条件。期間の決まりは、期間ごとの数字と同じである(`since` は含み、`until` は含まない)。 */
export type SettingChangeListQuery = {
  readonly period: MetricsPeriod;
  /** 読む件数の上限。 */
  readonly limit: number;
};

/** 設定の履歴。新しい順に並ぶ。`hasMore` は、上限より古い変更が、期間の中に残っているか。 */
export type SettingChangeList = {
  readonly items: readonly SettingChangeRecord[];
  readonly hasMore: boolean;
};

export type ListSettingChanges = (
  query: SettingChangeListQuery,
) => SettingChangeList;

/**
 * 設定の履歴を読むユースケースを作る。
 *
 * 読むだけで、何も書かない。残っているかは、上限より1件多く読んで見分ける。
 *
 * @param deps 設定の履歴の読み出し。
 * @returns 期間と上限を受け取り、新しい順の履歴を返す関数。
 */
export function createListSettingChanges(deps: {
  readonly repository: SettingChangeRepository;
}): ListSettingChanges {
  return ({ period, limit }) => {
    const rows = deps.repository.list({ ...period, limit: limit + 1 });
    return { items: rows.slice(0, limit), hasMore: rows.length > limit };
  };
}
