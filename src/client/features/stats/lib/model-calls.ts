import { shareBar } from "@/client/features/stats/lib/share-bar";
import { usdText } from "@/client/features/stats/lib/stat-format";
import type {
  StatsTable,
  StatsTableCell,
  StatsTableColumn,
} from "@/client/features/stats/lib/stats-table";
import type { Metrics } from "@/shared/api-types";
import {
  METRIC_NONE_TEXT,
  MODEL_CALL_TEXT,
  modelCallCoverageText,
  modelCallEmptyText,
  modelCallOthersLabel,
} from "@/shared/metrics-text";

/**
 * モデルごとの呼び出しの節を作る材料。
 *
 * - `table`: モデルと effort の組ごとの表と、その下に出す、記録が届いた起動の数の文
 * - `empty`: 表に出す行がないときの、表の代わりの1文
 */
export type ModelCallsView =
  | {
      readonly kind: "table";
      readonly table: StatsTable;
      readonly coverage: string;
    }
  | { readonly kind: "empty"; readonly text: string };

// 列の幅(rem)は、名前と、いちばん長い値が収まる幅にする。値の左の余白(1.5rem)を含む。
// 見出しの幅に近い広さまで詰める。名前の列に、狭い幅(390px)でも、ふつうのモデルの名前が収まる幅を残すため。
// 狭い幅では、列の幅の合計が箱より広いので、表だけが横にスクロールする。
const COLUMNS: readonly StatsTableColumn[] = [
  { id: "effort", label: MODEL_CALL_TEXT.effort, width: 5.5 },
  { id: "requests", label: MODEL_CALL_TEXT.requests, width: 4.5 },
  { id: "failures", label: MODEL_CALL_TEXT.failures, width: 3 },
  { id: "costUsd", label: MODEL_CALL_TEXT.costUsd, width: 4.5 },
];

// effort は、送り手が書いた値で、長さが決まっていないので、列の中で切る。
function effortCell(effort: string | null): StatsTableCell {
  return effort === null
    ? { id: "effort", text: MODEL_CALL_TEXT.effortUnrecorded, muted: true }
    : { id: "effort", text: effort, clip: true };
}

function countCells(row: {
  readonly requests: number;
  readonly failures: number;
  readonly costUsd: number | null;
}) {
  return [
    { id: "requests", text: String(row.requests) },
    { id: "failures", text: String(row.failures) },
    { id: "costUsd", text: usdText(row.costUsd) },
  ];
}

/**
 * モデルごとの呼び出しの節を作る。
 *
 * 行は、モデルと effort の組ごとである。順は、サーバーが返した順(費用の高い順)のままにする。名前のない行は、最後に来る。
 * 名前のない行と、上限を超えた組をまとめた行(最後)は、「記録なし」の行と同じく、控えめに出す。
 * effort の記録がない行は、effort の値だけを、控えめに出す。
 * 数字の意味と数え方は `docs/reference/metrics.md` の「モデルごとの呼び出し」にある。
 * 実行の費用の数字とは別の出どころなので、合計は出さない。
 * 名前の下の棒は、費用の割合である。分母は、表に出した行の費用の合計(まとめた行を含む)で、費用のない行は 0 として足す。
 *
 * @param calls 期間の、モデルごとの呼び出しの数字。
 * @returns 行があれば、表と記録が届いた起動の数の文。なければ、表の代わりの1文。
 */
export function modelCallsView(calls: Metrics["modelCalls"]): ModelCallsView {
  const { rows, others } = calls.byEffort;
  if (rows.length === 0) {
    return { kind: "empty", text: modelCallEmptyText(calls.launches) };
  }
  const costTotal = [
    ...rows.map((row) => row.costUsd ?? 0),
    others?.costUsd ?? 0,
  ].reduce((sum, cost) => sum + cost, 0);
  return {
    kind: "table",
    table: {
      id: "modelCalls",
      title: MODEL_CALL_TEXT.title,
      rowHeader: MODEL_CALL_TEXT.model,
      labelWidth: "model",
      clipLabels: true,
      columns: COLUMNS,
      rows: [
        ...rows.map((row) => ({
          // 同じモデルの行が重なるので、鍵は、モデルと effort の両方から作る。JSON の配列なので、名前のない行や、まとめた行(`others`)と、取り違えない。
          id: JSON.stringify([row.model, row.effort]),
          label: row.model ?? MODEL_CALL_TEXT.unnamed,
          unrecorded: row.model === null,
          bar: shareBar(row.costUsd ?? 0, costTotal),
          cells: [effortCell(row.effort), ...countCells(row)],
        })),
        // 上限を超えた組は、最後の1行にまとめてある。名前のない行と同じく、控えめに出す。effort は1つに決まらないので、出さない。
        ...(others === null
          ? []
          : [
              {
                id: "others",
                label: modelCallOthersLabel(others.groups),
                unrecorded: true,
                bar: shareBar(others.costUsd ?? 0, costTotal),
                cells: [
                  { id: "effort", text: METRIC_NONE_TEXT },
                  ...countCells(others),
                ],
              },
            ]),
      ],
    },
    coverage: modelCallCoverageText(calls.launches, calls.launchesWithRecords),
  };
}
