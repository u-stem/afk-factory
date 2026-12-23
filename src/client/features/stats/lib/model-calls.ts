import { shareBar } from "@/client/features/stats/lib/share-bar";
import { usdText } from "@/client/features/stats/lib/stat-format";
import type {
  StatsTable,
  StatsTableColumn,
} from "@/client/features/stats/lib/stats-table";
import type { Metrics } from "@/shared/api-types";
import {
  MODEL_CALL_TEXT,
  modelCallCoverageText,
  modelCallEmptyText,
  modelCallOthersLabel,
} from "@/shared/metrics-text";

/**
 * 「モデル」のタブの本文を作る材料。
 *
 * - `table`: モデルごとの表と、その下に出す、記録が届いた起動の数の文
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
// 値が広がったときは、表だけが横にスクロールする。
const COLUMNS: readonly StatsTableColumn[] = [
  { id: "requests", label: MODEL_CALL_TEXT.requests, width: 4.5 },
  { id: "failures", label: MODEL_CALL_TEXT.failures, width: 3 },
  { id: "costUsd", label: MODEL_CALL_TEXT.costUsd, width: 4.5 },
];

function cellsOf(row: {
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
 * 「モデル」のタブの本文を作る。
 *
 * 行の順は、サーバーが返した順(費用の高い順)のままにする。名前のない行は、最後に来る。
 * 名前のない行と、上限を超えたモデルをまとめた行(最後)は、「記録なし」の行と同じく、控えめに出す。
 * 数字の意味と数え方は `docs/reference/metrics.md` の「モデルごとの呼び出し」にある。
 * 実行の費用の数字とは別の出どころなので、合計は出さない。
 * 名前の下の棒は、費用の割合である。分母は、表に出した行の費用の合計(まとめた行を含む)で、費用のない行は 0 として足す。
 *
 * @param calls 期間の、モデルごとの呼び出しの数字。
 * @returns 行があれば、表と記録が届いた起動の数の文。なければ、表の代わりの1文。
 */
export function modelCallsView(calls: Metrics["modelCalls"]): ModelCallsView {
  if (calls.models.length === 0) {
    return { kind: "empty", text: modelCallEmptyText(calls.launches) };
  }
  const costTotal = [
    ...calls.models.map((row) => row.costUsd ?? 0),
    calls.others?.costUsd ?? 0,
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
        ...calls.models.map((row) => ({
          // 名前に「unnamed」や「others」を持つモデルと、名前のない行やまとめた行を、取り違えない。名前は、鍵に使うので、前に印を付ける。
          id: row.model === null ? "unnamed" : `model:${row.model}`,
          label: row.model ?? MODEL_CALL_TEXT.unnamed,
          unrecorded: row.model === null,
          bar: shareBar(row.costUsd ?? 0, costTotal),
          cells: cellsOf(row),
        })),
        // 上限を超えたモデルは、最後の1行にまとめてある。名前のない行と同じく、控えめに出す。
        ...(calls.others === null
          ? []
          : [
              {
                id: "others",
                label: modelCallOthersLabel(calls.others.models),
                unrecorded: true,
                bar: shareBar(calls.others.costUsd ?? 0, costTotal),
                cells: cellsOf(calls.others),
              },
            ]),
      ],
    },
    coverage: modelCallCoverageText(calls.launches, calls.launchesWithRecords),
  };
}
