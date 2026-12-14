import type { RenderEnv } from "@/cli/context";
import type { Safe } from "@/cli/lib/safe";
import { formatTable } from "@/cli/table";
import type { SettingChange } from "@/shared/api-types";
import { formatDateTime } from "@/shared/date-format";
import {
  settingChangeActorText,
  settingChangeKeyText,
  settingChangeTargetText,
  settingValueText,
} from "@/shared/setting-change-text";

/** 変更が1つもないときの文。 */
export const NO_SETTING_CHANGES_TEXT = "この期間に設定の変更はありません。";

/**
 * 設定の履歴を、1つの変更を1行にした表にする。
 *
 * 並びは、受け取った順(新しい順)のままにする。値は、真偽を「入」「切」にして、短く書く。
 * 値がなかったことと、なくなったことは「—」で書く。
 *
 * @param items 設定の履歴。新しい順。
 * @param env 端末の状態。
 * @returns 出力する行。1つもなければ、ないことを伝える1行。
 */
export function renderSettingChanges(
  items: readonly Safe<SettingChange>[],
  env: RenderEnv,
): string[] {
  if (items.length === 0) return [NO_SETTING_CHANGES_TEXT];
  const header = ["日時", "変えた者", "対象", "項目", "前", "後"];
  return formatTable(
    [
      { cells: header.map((text) => ({ text, paint: env.style.dim })) },
      ...items.map((change) => ({
        cells: [
          {
            text: formatDateTime(
              new Date(change.changedAt),
              env.now,
              env.timeZone,
            ),
          },
          { text: settingChangeActorText(change) },
          { text: settingChangeTargetText(change), paint: env.style.bold },
          { text: settingChangeKeyText(change) },
          { text: settingValueText(change.before) },
          { text: settingValueText(change.after) },
        ],
      })),
    ],
    {
      align: ["left", "left", "left", "left", "left", "left"],
      flex: 2,
      indent: "",
      width: env.width,
    },
  );
}

/**
 * 履歴の後に添える、続きの案内を決める。
 *
 * 結果ではなく助言なので、標準エラーに書く。
 *
 * @param hasMore 上限より古い変更が、期間の中に残っているか。
 * @param limit 読んだ件数の上限。
 * @param ceiling 件数の上限の最大。
 * @returns 案内の文。続きがなければ undefined。
 */
export function settingChangesNotice(
  hasMore: boolean,
  limit: number,
  ceiling: number,
): string | undefined {
  if (!hasMore) return undefined;
  return limit < ceiling
    ? "さらに古い変更があります。--limit で件数を増やせます。"
    : `新しい ${ceiling} 件までを読みました。--since と --until で期間を絞ってください。`;
}
