import type { SettingChangeList } from "@/server/application/list-setting-changes";
import { isReadableSettingChange } from "@/server/domain/setting-change";

/**
 * 設定の履歴を、画面の API の応答の形にする。
 *
 * 時刻は ISO の文字列にする。値は、保存した JSON の値のまま渡す。
 * 読めなかった行は、行の ID と、読めなかった列の名前(`unreadable`)だけを渡す。
 *
 * @param list ユースケースの答え。
 */
export function toSettingChangesResponse(list: SettingChangeList) {
  return {
    items: list.items.map((change) =>
      isReadableSettingChange(change)
        ? {
            id: change.id,
            scope: change.scope,
            targetId: change.targetId,
            targetLabel: change.targetLabel,
            key: change.key,
            before: change.before,
            after: change.after,
            changedAt: change.changedAt.toISOString(),
            actor: change.actor,
            entry: change.entry,
          }
        : { id: change.id, unreadable: change.unreadable },
    ),
    hasMore: list.hasMore,
  };
}
