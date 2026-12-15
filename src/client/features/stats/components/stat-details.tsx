import { StatsSection } from "@/client/features/stats/components/stats-section";
import type {
  DetailColumns,
  DetailGroup,
} from "@/client/features/stats/lib/stats-view";
import { cn } from "@/client/lib/utils";
import { METRIC_NONE_TEXT } from "@/shared/metrics-text";

/**
 * 明細。上の4つの数字に出さない数字を、まとまりごとに、名前と値の行で並べる。
 *
 * まとまりは、画面のほかの節と同じ形にする。控えめな見出しと、その下の区切り線の下に、行を並べる(`StatsSection`)。
 * 広い幅では、列を左から並べ、上端をそろえる。狭い幅では、列の順に、1列に積む。
 * 値は右に寄せ、桁をそろえる。
 */
export function StatDetails({ columns }: { columns: DetailColumns }) {
  return (
    // 2列に分けるのは、本文の幅が、いちばん長い名前と値が1行に収まる幅を、2つ並べられるときだけにする。
    // 節の上の余白(mt-9)が、列の中の節の間と、上のグラフとの間を取る。
    <div className="grid gap-x-12 @3xl:grid-cols-2">
      {columns.map((groups, index) => (
        <div key={index} className="min-w-0">
          {groups.map((group) => (
            <DetailBlock key={group.id} group={group} />
          ))}
        </div>
      ))}
    </div>
  );
}

/**
 * 明細の行。名前を左、値を右に置き、行の間を細い線で区切る。
 *
 * まとまりの節(`StatDetails`)と、「監査」のタブの監査の数が、同じ見た目で使う。
 */
export function DetailRows({ rows }: { rows: DetailGroup["rows"] }) {
  return (
    <dl className="pt-1">
      {rows.map((row) => (
        <div
          key={row.id}
          className="flex items-baseline justify-between gap-6 border-t border-border/60 py-2 text-sm first:border-t-0 last:pb-0"
        >
          <dt className="text-muted-foreground">{row.label}</dt>
          {/* 全角のかっこの字の空きを詰める(`halt`)。「75%（9 / 12）」の右端が、ほかの行の値の右端からずれないようにする。 */}
          <dd
            className={cn(
              "shrink-0 text-right tabular-nums [font-feature-settings:'halt']",
              row.value === METRIC_NONE_TEXT && "text-muted-foreground",
            )}
          >
            {row.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function DetailBlock({ group }: { group: DetailGroup }) {
  return (
    <StatsSection title={group.title}>
      <DetailRows rows={group.rows} />
    </StatsSection>
  );
}
