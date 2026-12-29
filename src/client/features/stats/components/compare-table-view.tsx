import { useId } from "react";

import { ShareBarTrack } from "@/client/features/stats/components/share-bar";
import type {
  CompareCell,
  CompareTable,
} from "@/client/features/stats/lib/compare-table";
import { watchTableOverflow } from "@/client/lib/table-overflow";
import { cn } from "@/client/lib/utils";
import { METRIC_NONE_TEXT } from "@/shared/metrics-text";

// 行の名前の列は、横にスクロールしても、左端に留める。地を塗らないと、後ろを通る数字が透ける。
// 右の縁に、地の色から透明へ薄れる帯を足す。数字が列の縁で切れて、ごみの字に見えないようにする。
const STICKY_LABEL =
  "sticky left-0 z-10 bg-background px-3 text-left whitespace-nowrap text-muted-foreground after:pointer-events-none after:absolute after:inset-y-0 after:left-full after:w-3 after:bg-linear-to-r after:from-background after:to-transparent @xl:px-4";

/**
 * 区分(行)ごとの割合を、棒の長さで見比べる表。角の丸い箱に収める。
 *
 * 値は、割合を大きく、裏づけの数を小さく添え、その下に棒を引く。数だけの値は、数だけを書く。
 * 棒の始まりを列の左端にそろえるので、値も左に寄せる。
 * 狭い幅では、表だけを箱の中で横にスクロールさせ、ページの幅は動かさない。
 *
 * @param props.table 描く表。
 * @param props.dense 狭い幅で、裏づけの数を隠すか。横にスクロールさせずに、列をすべて見せる表が使う。
 */
export function CompareTableView({
  table,
  dense = false,
}: {
  table: CompareTable;
  dense?: boolean;
}) {
  const captionId = useId();
  return (
    <div className="overflow-hidden rounded-xl border border-border">
      {/* 箱は、あふれている間だけ、領域の役割と、表題を指す名前と、止まり先を持つ(`watchTableOverflow`)。 */}
      <div ref={watchTableOverflow} className="scroll-shadow-x overflow-x-auto">
        {/* 行の間の線は、セルに引く。`border-collapse` では、横にスクロールしたとき、名前の列の線が置いていかれる。 */}
        {/* 広い幅では、列の幅をそろえる(`table-fixed`)。期間を替えたときに、列が動かないようにするため。狭い幅では、中身に合わせて詰める。 */}
        <table className="w-full border-separate border-spacing-0 text-label tabular-nums @3xl:table-fixed">
          <colgroup>
            <col className="@3xl:w-44" />
            <col span={table.columns.length} />
          </colgroup>
          <caption id={captionId} className="sr-only">
            {table.title}
          </caption>
          <thead>
            <tr className="text-xs">
              <th scope="col" className={cn(STICKY_LABEL, "pt-3 pb-2")}>
                <span className="sr-only">{table.rowHeader}</span>
              </th>
              {table.columns.map((column) => (
                <th
                  key={column.id}
                  scope="col"
                  className="px-3 pt-3 pb-2 text-left font-medium whitespace-nowrap text-muted-foreground @xl:px-4"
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
                    "border-t border-border py-3 align-top font-normal",
                  )}
                >
                  {row.label}
                </th>
                {row.cells.map((cell) => (
                  <td
                    key={cell.id}
                    className="border-t border-border px-3 py-3 align-top whitespace-nowrap @xl:px-4"
                  >
                    <CellValue cell={cell} dense={dense} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function CellValue({ cell, dense }: { cell: CompareCell; dense: boolean }) {
  return (
    <>
      <span
        className={
          cell.text === METRIC_NONE_TEXT
            ? "text-muted-foreground"
            : "font-medium"
        }
      >
        {cell.text}
      </span>
      {cell.counts !== undefined && (
        <span
          className={cn(
            "ml-1.5 text-xs text-muted-foreground",
            dense && "hidden @xl:inline",
          )}
        >
          {cell.counts}
        </span>
      )}
      <ShareBarTrack bar={cell.bar} tone="accent" className="mt-2 min-w-12" />
    </>
  );
}
