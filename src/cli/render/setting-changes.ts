import type { RenderEnv } from "@/cli/context";
import type { Safe } from "@/cli/lib/safe";
import { formatTable } from "@/cli/table";
import type { SettingChangeItem } from "@/shared/api-types";
import { formatDateTime } from "@/shared/date-format";
import {
  settingChangeEntryText,
  settingChangeKeyText,
  settingChangeTargetText,
  settingValueText,
} from "@/shared/setting-change-text";

// 値がないことの印と、読めなかった行の空き。
const NONE = "—";

/** 変更が1つもないときの文。 */
export const NO_SETTING_CHANGES_TEXT = "この期間に設定の変更はありません。";

/**
 * 設定の履歴を、1つの変更を1行にした表にする。
 *
 * 並びは、受け取った順(新しい順)のままにする。値は、真偽を「入」「切」にして、短く書く。
 * 値がなかったことと、なくなったことは「—」で書く。
 * 対象と値は、リポジトリの名前などを含むので、切らない。
 * 幅が足りなければ、後の値を折る。それでも足りなければ、項目から後ろを、行の下の1行に移す。
 * 日時と入口と前の値は薄く、対象は太字にする。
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
                { text: NONE, paint: env.style.dim },
                { text: NONE, paint: env.style.dim },
                {
                  text: `読めない行（#${change.id}）`,
                  paint: env.style.bold,
                },
                { text: `読めなかった列: ${change.unreadable}` },
                { text: NONE, paint: env.style.dim },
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
                  paint: env.style.dim,
                },
                {
                  text: settingChangeEntryText(change),
                  paint: env.style.dim,
                },
                {
                  text: settingChangeTargetText(change),
                  paint: env.style.bold,
                },
                { text: settingChangeKeyText(change) },
                {
                  text: settingValueText(change.before),
                  paint: env.style.dim,
                },
                { text: settingValueText(change.after) },
              ],
            },
      ),
    ],
    {
      align: ["left", "left", "left", "left", "left", "left"],
      flex: 5,
      indent: "",
      width: env.width,
      overflow: "wrap",
      fold: 3,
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
    : `新しい${ceiling}件までを読みました。--since と --until で期間を絞ってください。`;
}
