import { useId } from "react";

import type { StatsTable } from "@/client/features/stats/lib/stats-table";
import { watchTableOverflow } from "@/client/lib/table-overflow";
import { cn } from "@/client/lib/utils";
import { METRIC_NONE_TEXT } from "@/shared/metrics-text";

// 値の列の左の余白。列の間は、数字の桁が離れて読めるだけ空ける。
const CELL_GAP = "pl-6";

// 行の名前の列の幅。広い幅では、どの表も長い名前の幅にして、列の位置をそろえる。
// 狭い幅では、名前に合わせる。名前の列が広いと、横にスクロールして見える数字の列が、足りなくなるため。
const LABEL_WIDTH = {
  short: "w-28 @3xl:w-[10.5rem]",
  long: "w-[10.5rem]",
} as const;

// 名前の列が残りの幅を受ける表(`labelWidth: "rest"`)の、名前の列の下限(rem)。
// 残りが下限より狭くなる幅では、表の幅を下限と数字の列の合計に保ち、箱の中で横にスクロールさせる。
// 390px のスマホの幅(箱が 350px ほど)で、数字の列を詰めた表が、スクロールせずに収まる値にする。
const REST_LABEL_MIN_REM = 9.5;

// 行の名前の列は、横にスクロールしても、左端に留める。地を塗らないと、後ろを通る数字が透ける。
// 右の縁に、地の色から透明へ薄れる帯を足す。数字が列の縁で切れて、ごみの字に見えないようにする。次の列の左の余白(`pl-6`)に収まる幅にする。
const STICKY_LABEL =
  "sticky left-0 z-10 bg-background after:pointer-events-none after:absolute after:inset-y-0 after:left-full after:w-3 after:bg-linear-to-r after:from-background after:to-transparent";

/**
 * 統計の表。行(名前)と列(指標)でできた数字を、表で見せる。
 *
 * 名前と値の行(`StatDetails`)ではなく、区分をまたいで値を比べるときに使う。
 * 節の見出しと線は、置く側が持つ(`StatsSection`)。ここは、線の下の表だけを描く。
 * 行の名前が長いときは、`clipLabels` を持つ表だけ、折り返さず「…」で切る。切る範囲は、名前の列の中である。
 * 名前の列の幅は、`labelWidth` が決める。`rest` は、残りの幅をすべて受けるので、広い幅では名前が切れない。
 *
 * @param props.table 描く表。
 */
export function StatsTableView({ table }: { table: StatsTable }) {
  const captionId = useId();
  const rest = table.labelWidth === "rest";
  return (
    // 狭い幅では、表だけを箱の中で横にスクロールさせ、ページの幅は動かさない。箱は、あふれている間だけ、領域の役割と、表題を指す名前と、止まり先を持つ(`watchTableOverflow`)。
    <div ref={watchTableOverflow} className="scroll-shadow-x overflow-x-auto">
      {/* 見出しの行は、上の余白を、下の余白より広く取る。最後の行の下の余白だけを詰める(`tbody` の中に限る)。見出しの字が、最初の行の線に付かないようにするため。 */}
      {/* 行の間の線は、セルに引く。`border-collapse` では、横にスクロールしたとき、名前の列の線が置いていかれる。 */}
      {/* 列の幅は、列ごとに決める(`table-fixed`)。同じ種類の表が、列の位置をそろえる。幅の合計より狭い所では、箱の中で横にスクロールする。 */}
      <table
        className="w-full table-fixed border-separate border-spacing-0 text-sm tabular-nums [&_tbody_tr:last-child>*]:pb-0"
        style={
          rest
            ? {
                minWidth: `${
                  REST_LABEL_MIN_REM +
                  table.columns.reduce(
                    (total, column) => total + column.width,
                    0,
                  )
                }rem`,
              }
            : undefined
        }
      >
        <colgroup>
          {/* 幅を決めない列は、table-fixed で、残りの幅をすべて受ける。 */}
          <col className={rest ? undefined : LABEL_WIDTH[table.labelWidth]} />
          {table.columns.map((column) => (
            <col key={column.id} style={{ width: `${column.width}rem` }} />
          ))}
        </colgroup>
        <caption id={captionId} className="sr-only">
          {table.title}
        </caption>
        <thead>
          <tr>
            <th
              scope="col"
              className={cn(STICKY_LABEL, "pt-3 pb-2 pr-4 text-left")}
            >
              <span className="sr-only">{table.rowHeader}</span>
            </th>
            {table.columns.map((column) => (
              <th
                key={column.id}
                scope="col"
                className={cn(
                  CELL_GAP,
                  "pt-3 pb-2 text-right text-xs font-normal whitespace-nowrap text-muted-foreground",
                )}
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row) => (
            <tr key={row.id}>
              <th
                scope="row"
                className={cn(
                  STICKY_LABEL,
                  "border-t border-border/60 py-2 pr-4 text-left font-normal whitespace-nowrap text-muted-foreground",
                )}
              >
                {/* 切るのは中の箱で、行の名前のセルではない。セルを切ると、右の縁の薄れる帯(`after`)も切れる。 */}
                {table.clipLabels === true ? (
                  <span className="block truncate">{row.label}</span>
                ) : (
                  row.label
                )}
              </th>
              {row.cells.map((cell) => (
                <td
                  key={cell.id}
                  className={cn(
                    CELL_GAP,
                    "border-t border-border/60 py-2 text-right whitespace-nowrap [font-feature-settings:'halt']",
                    (row.unrecorded || cell.text === METRIC_NONE_TEXT) &&
                      "text-muted-foreground",
                  )}
                >
                  {cell.text}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
