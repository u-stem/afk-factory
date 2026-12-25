import { Phrases } from "@/client/components/phrases";
import { ShareBarTrack } from "@/client/features/stats/components/share-bar";
import { StatsSection } from "@/client/features/stats/components/stats-section";
import type {
  DetailColumns,
  DetailGroup,
} from "@/client/features/stats/lib/stats-view";
import { cn } from "@/client/lib/utils";
import { METRIC_NONE_TEXT } from "@/shared/metrics-text";

/**
 * 明細。上の大きな数字に出さない数字を、まとまりごとに、名前と値の行で並べる。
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
 * 行が棒(`bar`)を持つときは、値の下に、行の幅いっぱいの細い棒を引く(`ShareBarTrack`)。
 */
export function DetailRows({ rows }: { rows: DetailGroup["rows"] }) {
  return (
    <dl className="pt-1">
      {rows.map((row) => (
        <div
          key={row.id}
          className={cn(
            "group/row relative flex items-baseline justify-between gap-6 border-t border-border/60 pt-2 text-sm first:border-t-0",
            // 棒のある行は、文字の下に棒の分の高さを足す。棒の上と下の空きは、どちらも 8px にする。最後の行は、下の余白を取らないので、棒を下の縁に付ける。
            row.bar === undefined ? "pb-2 last:pb-0" : "pb-5 last:pb-3",
          )}
        >
          {/* 内部エラーの種類は、空白のない長い名前を持つので、語の途中でも折る。 */}
          <dt className="min-w-0 wrap-anywhere text-muted-foreground">
            {row.label}
            {/* 棒は行の幅いっぱいに、文字の下へ置く。行の幅は取らない。`dl` の中に `div` 以外を置けないので、`dt` の中の `span` で描き、位置は行に対して決める。 */}
            <ShareBarTrack
              bar={row.bar}
              tone={row.subdued === true ? "rest" : "accent"}
              className="absolute inset-x-0 bottom-2 group-last/row:bottom-0"
            />
          </dt>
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
      {group.emptyText === undefined ? (
        <DetailRows rows={group.rows} />
      ) : (
        <p className="pt-3 text-sm text-pretty text-muted-foreground">
          <Phrases text={group.emptyText} />
        </p>
      )}
    </StatsSection>
  );
}
