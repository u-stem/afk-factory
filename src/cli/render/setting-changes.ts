import type { RenderEnv } from "@/cli/context";
import { flowLines } from "@/cli/lib/prose";
import type { Safe } from "@/cli/lib/safe";
import { displayWidth, padEnd, toOneLine } from "@/cli/lib/text";
import { wrapKeepingWords } from "@/cli/lib/wrap";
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

// 列と列の間の空白。
const GAP = "  ";

/** 変更が1つもないときの文。 */
export const NO_SETTING_CHANGES_TEXT = "この期間に設定の変更はありません。";

// 端末で、項目を書く列の最も広い幅。1つの長い項目名が、値の列を潰さないようにする。
const ITEM_WIDTH = 40;

// 値の列を、これより狭くはしない。
const MIN_VALUE_WIDTH = 16;

// 端末に出す、1つの変更。
type Entry = {
  readonly date: string;
  readonly item: string;
  readonly values: string;
  /** 下の行に薄く書く、対象と入口。読めない行は、持たない。 */
  readonly meta: string | undefined;
};

function entryOf(change: Safe<SettingChangeItem>, env: RenderEnv): Entry {
  if ("unreadable" in change) {
    return {
      date: NONE,
      item: `読めない行（#${change.id}）`,
      values: `読めなかった列: ${change.unreadable}`,
      meta: undefined,
    };
  }
  return {
    date: formatDateTime(new Date(change.changedAt), env.now, env.timeZone),
    item: settingChangeKeyText(change),
    values: `${settingValueText(change.before)} → ${settingValueText(change.after)}`,
    meta: `${settingChangeTargetText(change)} · ${settingChangeEntryText(change)}`,
  };
}

// 端末に出す。1つの変更を2行にする。1行目は、日時、項目、前と後の値で、何が変わったかを先に言う。
// 2行目は、項目の位置から、薄く、対象と入口を書く。項目の列は、行をまたいでそろえる。
function terminalLines(
  items: readonly Safe<SettingChangeItem>[],
  env: RenderEnv,
  width: number,
): string[] {
  const entries = items.map((change) => {
    const entry = entryOf(change, env);
    return {
      ...entry,
      date: toOneLine(entry.date),
      item: toOneLine(entry.item),
      values: toOneLine(entry.values),
      meta: entry.meta === undefined ? undefined : toOneLine(entry.meta),
    };
  });
  const { style } = env;
  const dateWidth = Math.max(...entries.map((e) => displayWidth(e.date)));
  const itemWidth = Math.min(
    ITEM_WIDTH,
    Math.max(...entries.map((e) => displayWidth(e.item))),
  );
  const itemColumn = dateWidth + GAP.length;
  const valueColumn = itemColumn + itemWidth + GAP.length;
  const room = Math.max(MIN_VALUE_WIDTH, width - valueColumn);
  return entries.flatMap((entry) => {
    const pieces = wrapKeepingWords(entry.values, room);
    return [
      `${style.dim(padEnd(entry.date, dateWidth))}${GAP}${style.bold(padEnd(entry.item, itemWidth))}${GAP}${pieces.slice(0, 1).join("")}`.trimEnd(),
      ...pieces.slice(1).map((piece) => `${" ".repeat(valueColumn)}${piece}`),
      ...(entry.meta === undefined
        ? []
        : flowLines(entry.meta, {
            first: " ".repeat(itemColumn),
            width,
            paint: style.dim,
          })),
    ];
  });
}

/**
 * 設定の履歴を、変更ごとにして出す。
 *
 * 並びは、受け取った順(新しい順)のままにする。値は、真偽を「入」「切」にして、短く書く。
 * 値がなかったことと、なくなったことは「—」で書く。複数行の値(コミットの署名)は、`toOneLine` で1行にまとめる。
 * 端末では、1つの変更を2行にして、何が変わったかを先に言う。値と対象は、切らない。
 * - 1行目: 日時(薄く)、項目(太字)、前と後の値
 * - 2行目: 項目の位置から、薄く、対象と入口
 * 端末でないとき(パイプとファイル)は、日時、入口、対象、項目、前、後の表にする。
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
  if (env.width !== undefined) return terminalLines(items, env, env.width);
  const header = ["日時", "入口", "対象", "項目", "前", "後"];
  return formatTable(
    [
      { cells: header.map((text) => ({ text })) },
      ...items.map((change) =>
        "unreadable" in change
          ? {
              cells: [
                { text: NONE },
                { text: NONE },
                { text: `読めない行（#${change.id}）` },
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
                { text: settingChangeTargetText(change) },
                { text: settingChangeKeyText(change) },
                { text: settingValueText(change.before) },
                { text: settingValueText(change.after) },
              ],
            },
      ),
    ],
    {
      align: ["left", "left", "left", "left", "left", "left"],
      flex: 2,
      indent: "",
      width: undefined,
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
