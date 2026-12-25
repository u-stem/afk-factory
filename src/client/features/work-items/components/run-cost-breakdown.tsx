import type {
  Run,
  WorkItemKind,
} from "@/client/features/work-items/api/work-items-api";
import { cn } from "@/client/lib/utils";
import {
  COST_BREAKDOWN_TEXTS,
  type CostBreakdownRow,
  costBreakdownRows,
} from "@/shared/run-cost-text";

// 行の上の余白と線。混ざった工程の組の行は、上の行の続きなので、線を引かない。
function rowEdge(row: CostBreakdownRow): string {
  return row.kind === "part" ? "pb-1.5" : "border-t border-border/60 py-1.5";
}

function BreakdownRow({ row }: { row: CostBreakdownRow }) {
  return (
    <tr
      className={cn(
        "align-top",
        row.kind !== "step" && "text-muted-foreground",
      )}
    >
      <th
        scope="row"
        className={cn(
          rowEdge(row),
          "pr-3 text-left font-normal @md:whitespace-nowrap",
        )}
      >
        {/* 組の行の工程名は、上の行にあるので見せない。読み上げでは、どの工程の分かを言う。 */}
        <span className={cn(row.kind === "part" && "sr-only")}>{row.step}</span>
        {row.modelAndEffort !== null && (
          <span className="block wrap-anywhere text-muted-foreground @md:hidden">
            {row.modelAndEffort}
          </span>
        )}
      </th>
      <td
        className={cn(
          rowEdge(row),
          "pr-3 wrap-anywhere text-muted-foreground @max-md:hidden",
        )}
      >
        {row.modelAndEffort}
      </td>
      <td
        className={cn(
          rowEdge(row),
          "text-right whitespace-nowrap",
          !row.hasCost && "text-muted-foreground",
        )}
      >
        {row.cost}
      </td>
    </tr>
  );
}

/**
 * 実行の回の中身に置く、工程ごとの費用の内訳の表。折り畳まない。
 *
 * 行の言葉と数字は、`afkctl show` と同じ関数(`costBreakdownRows`)が決める。
 * 狭い幅では、モデルと effort を工程名の下に置く。表の行を別の並べ方に変えると、読み上げが表として読めなくなることがあるので、列を隠して、工程名のセルの中に出す。片方だけが見え、読み上げも片方だけを読む。
 * 名前は、エージェントの実行が送ったものなので、文字としてだけ出す。
 *
 * @param props `breakdown` は、実行の費用の内訳。`itemKind` は、工程名を決める作業項目の種別。
 */
export function RunCostBreakdown({
  breakdown,
  itemKind,
}: {
  breakdown: NonNullable<Run["costBreakdown"]>;
  itemKind: WorkItemKind;
}) {
  return (
    <div className="@container relative">
      <table className="w-full border-separate border-spacing-0 text-[13px] tabular-nums">
        <caption className="pb-1 text-left font-semibold text-muted-foreground">
          {COST_BREAKDOWN_TEXTS.heading}
        </caption>
        {/* 狭い幅では、列の名前を見せない。読み上げには残す。 */}
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th
              scope="col"
              className="text-left font-normal @md:border-t @md:border-border/60 @md:py-1.5 @md:pr-3"
            >
              <span className="@max-md:sr-only">
                {COST_BREAKDOWN_TEXTS.step}
              </span>
            </th>
            <th
              scope="col"
              className="border-t border-border/60 py-1.5 pr-3 text-left font-normal @max-md:hidden"
            >
              {COST_BREAKDOWN_TEXTS.modelAndEffort}
            </th>
            <th
              scope="col"
              className="text-right font-normal @md:border-t @md:border-border/60 @md:py-1.5"
            >
              <span className="@max-md:sr-only">
                {COST_BREAKDOWN_TEXTS.cost}
              </span>
            </th>
          </tr>
        </thead>
        <tbody>
          {costBreakdownRows(breakdown, itemKind).map((row) => (
            <BreakdownRow
              key={`${row.kind}:${row.step}:${row.modelAndEffort ?? ""}`}
              row={row}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}
