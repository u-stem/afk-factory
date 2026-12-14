import type { RenderEnv } from "@/cli/context";
import type { Safe } from "@/cli/lib/safe";
import { toOneLine, truncate } from "@/cli/lib/text";
import { formatTable } from "@/cli/table";
import type { SettingChange, SettingChangeItem } from "@/shared/api-types";
import { formatDateTime } from "@/shared/date-format";
import {
  settingChangeEntryText,
  settingChangeKeyText,
  settingChangeTargetText,
  settingValueText,
} from "@/shared/setting-change-text";

// 値がないことの印と、読めなかった行の空き。
const NONE = "—";

// 「前」と「後」の列の、最も広い幅。長い値が、対象の列を潰さないようにする。
const VALUE_WIDTH = 24;

// 値を、1行にして、幅に収める。値は、サーバーが返した文字列を含むので、改行を畳んでから切る。
function valueCell(value: Safe<SettingChange>["before"]): string {
  return truncate(toOneLine(settingValueText(value)), VALUE_WIDTH);
}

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
  items: readonly Safe<SettingChangeItem>[],
  env: RenderEnv,
): string[] {
  if (items.length === 0) return [NO_SETTING_CHANGES_TEXT];
  const header = ["日時", "入口", "対象", "項目", "前", "後"];
  return formatTable(
    [
      { cells: header.map((text) => ({ text, paint: env.style.dim })) },
      ...items.map((change) =>
        "unreadable" in change
          ? {
              cells: [
                { text: NONE },
                { text: NONE },
                {
                  text: `読めない行（#${change.id}）`,
                  paint: env.style.bold,
                },
                { text: `読めなかった列: ${change.unreadable}` },
                { text: NONE },
                { text: NONE },
              ],
            }
          : {
              cells: [
                {
                  text: formatDateTime(
                    new Date(change.changedAt),
                    env.now,
                    env.timeZone,
                  ),
                },
                { text: settingChangeEntryText(change) },
                {
                  text: settingChangeTargetText(change),
                  paint: env.style.bold,
                },
                { text: settingChangeKeyText(change) },
                { text: valueCell(change.before) },
                { text: valueCell(change.after) },
              ],
            },
      ),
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
