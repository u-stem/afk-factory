import { Fragment } from "react";

import { StatsSection } from "@/client/features/stats/components/stats-section";
import { StatsTableView } from "@/client/features/stats/components/stats-table-view";
import {
  type ChangeTable,
  changeTables,
  UNRECORDED_NOTE,
} from "@/client/features/stats/lib/change-tables";
import type { Metrics } from "@/shared/api-types";

function ChangeTableView({ table }: { table: ChangeTable }) {
  return (
    <StatsSection title={table.title}>
      <StatsTableView table={table} />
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
 * 最初の節は、タブの並びの下から、ほかのタブの画面と同じ広さだけ空ける。ほかのタブが、大きな数字から始まるのと同じである。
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
