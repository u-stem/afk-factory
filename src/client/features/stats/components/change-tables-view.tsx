import { Fragment, useId } from "react";

import { StatsSection } from "@/client/features/stats/components/stats-section";
import {
  type ChangeTable,
  changeTables,
  UNRECORDED_NOTE,
} from "@/client/features/stats/lib/change-tables";
import { watchTableOverflow } from "@/client/lib/table-overflow";
import { cn } from "@/client/lib/utils";
import type { Metrics } from "@/shared/api-types";
import { METRIC_NONE_TEXT } from "@/shared/metrics-text";

// 値の列の左の余白。列の間は、数字の桁が離れて読めるだけ空ける。
const CELL_GAP = "pl-6";

// 行の名前の列の幅。広い幅では、どの表も長い名前の幅にして、列の位置をそろえる。
// 狭い幅では、名前に合わせる。名前の列が広いと、横にスクロールして見える数字の列が、足りなくなるため。
const LABEL_WIDTH = {
  short: "w-28 @3xl:w-[10.5rem]",
  long: "w-[10.5rem]",
} as const;

// 行の名前の列は、横にスクロールしても、左端に留める。地を塗らないと、後ろを通る数字が透ける。
// 右の縁に、地の色から透明へ薄れる帯を足す。数字が列の縁で切れて、ごみの字に見えないようにする。次の列の左の余白(`pl-6`)に収まる幅にする。
const STICKY_LABEL =
  "sticky left-0 z-10 bg-background after:pointer-events-none after:absolute after:inset-y-0 after:left-full after:w-3 after:bg-linear-to-r after:from-background after:to-transparent";

function ChangeTableView({ table }: { table: ChangeTable }) {
  const captionId = useId();
  return (
    <StatsSection title={table.title}>
      {/* 狭い幅では、表だけを箱の中で横にスクロールさせ、ページの幅は動かさない。箱は、あふれている間だけ、領域の役割と、表題を指す名前と、止まり先を持つ(`watchTableOverflow`)。 */}
      <div ref={watchTableOverflow} className="scroll-shadow-x overflow-x-auto">
        {/* 見出しの行は、上の余白を、下の余白より広く取る。最後の行の下の余白だけを詰める(`tbody` の中に限る)。見出しの字が、最初の行の線に付かないようにするため。 */}
        {/* 行の間の線は、セルに引く。`border-collapse` では、横にスクロールしたとき、名前の列の線が置いていかれる。 */}
        {/* 列の幅は、列ごとに決める(`table-fixed`)。同じ種類の表が、列の位置をそろえる。幅の合計より狭い所では、箱の中で横にスクロールする。 */}
        <table className="w-full table-fixed border-separate border-spacing-0 text-sm tabular-nums [&_tbody_tr:last-child>*]:pb-0">
          <colgroup>
            <col className={LABEL_WIDTH[table.labelWidth]} />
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
                  {row.label}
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
    </StatsSection>
  );
}

/**
 * 「変更」のタブの本文。変更の要約の区分ごとの数字を、表で並べる。
 *
 * 数字は、区分(行)と指標(列)でできているので、名前と値の行(`StatDetails`)ではなく、表にする。
 * 表は、画面のほかの節と同じ形にする。控えめな見出しと、その下の区切り線の下に、行を並べる(`StatsSection`)。
 * `metrics` は、枠のルートが読んだ期間の数字である(`changeTables` が表にする)。
 * 大きな数字と推移は持たない。区切りごとの数字は、変更の要約の区分を持たないため。
 * 最初の節は、タブの並びの下から、一覧のタブと同じ広さだけ空ける。ほかのタブが、大きな数字から始まるのと同じである。
 * 「記録なし」の行の意味を伝える1文は、その行を持つ最後の表の下に置く。
 */
export function ChangeTables({ metrics }: { metrics: Metrics }) {
  const tables = changeTables(metrics);
  // 「記録なし」の行を持つ、最後の表。1文は、その表の直下に置く。後ろの表には、その行がないので、後ろに置くと、どの行を指すかが読めない。
  const noted = tables.findLast((table) =>
    table.rows.some((row) => row.unrecorded),
  );
  return (
    // 最初の節の上の余白(`mt-9`)は、枠(`StatsPage`)の余白が取っているので、重ねない。
    <div className="[&>section:first-child]:mt-0">
      {tables.map((table) => (
        <Fragment key={table.id}>
          <ChangeTableView table={table} />
          {table === noted && (
            <p className="mt-4 text-[13px] text-muted-foreground">
              {UNRECORDED_NOTE}
            </p>
          )}
        </Fragment>
      ))}
    </div>
  );
}
