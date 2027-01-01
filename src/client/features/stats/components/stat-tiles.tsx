import { LayoutGroup, m } from "motion/react";
import { useId } from "react";

import { RadioGroup, RadioGroupItem } from "@/client/components/ui/radio-group";
import { Skeleton } from "@/client/components/ui/skeleton";
import { WrappedText } from "@/client/components/wrapped-text";
import {
  SPARKLINE_ROW,
  TileSparkline,
} from "@/client/features/stats/components/tile-sparkline";
import type { StatValue } from "@/client/features/stats/lib/stat-format";
import {
  trendMetricChangeHandler,
  type TrendMetricId,
} from "@/client/features/stats/lib/stats-chart";
import {
  type StatTile,
  tileName,
} from "@/client/features/stats/lib/stats-view";
import { SELECTION_SLIDE } from "@/client/lib/motion";
import { waveAt } from "@/client/lib/skeleton-wave";
import { cn } from "@/client/lib/utils";

// 数は大きく、単位は小さく控えめにする。出せない数字の印は、控えめな色の細い字にする。
// 単位の後ろに続く数との間は、単位の右の余白で空ける。
// 単位の行の高さは、1(`leading-none`)にする。親の行の高さ(`leading-8`)を引き継ぐと、字の大きさが違う2つの字が、基準線で揃って、行が伸びる。
// 単位のある数字(「34 %」)と、ない数字(「14」)で、枠の高さが替わってしまうため。
function ValueText({ value }: { value: StatValue }) {
  return value.map((part, index) => {
    switch (part.kind) {
      case "unit":
        return (
          <span
            key={index}
            className="mr-1.5 ml-0.5 text-read leading-none font-medium text-muted-foreground last:mr-0"
          >
            {part.text}
          </span>
        );
      case "none":
        return (
          <span key={index} className="font-normal text-muted-foreground">
            {part.text}
          </span>
        );
      case "amount":
        return <span key={index}>{part.text}</span>;
    }
  });
}

// 数字を収める枠。線は、枠の背景と、数字の間の隙間(1px)で引く。数字の背景は地の色にして、隙間だけに枠の色を見せる。
// 背景は、枠の線の内側だけに塗る。線の下にも塗ると、線だけ濃く(ダークでは明るく)重なるため。
function gridClass(count: number): string {
  return cn(
    "grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border bg-clip-padding",
    count === 3 ? "@2xl:grid-cols-3" : "@2xl:grid-cols-4",
  );
}

// 数字1つの枠。3つの数字は、狭い幅の2列の枠に、空きを残さない。
function tileClass(count: number): string {
  return cn(
    "row-span-4 grid grid-rows-subgrid gap-y-0 bg-background px-4 py-4 text-left",
    count === 3 && "last:col-span-2 @2xl:last:col-span-1",
  );
}

// 数字の4つの行。待つ間の骨組みも、同じ高さにする。
const LABEL_ROW = "block text-note leading-snug text-muted-foreground";
const VALUE_ROW =
  "mt-2 block text-2xl leading-8 font-semibold tracking-tight tabular-nums";
const DETAIL_ROW =
  "mt-0.5 block min-h-5 text-note leading-5 text-muted-foreground tabular-nums";

// 値と小さな行の、骨組みの幅。どれも同じ幅だと、表の罫線のように見えるので、少しずつ変える。
const SKELETON_WIDTHS = [
  { value: "w-10", detail: "w-20" },
  { value: "w-16", detail: "w-24" },
  { value: "w-14", detail: "w-20" },
  { value: "w-20", detail: "w-28" },
] as const;

/**
 * 数字を読み込む間の、大きな数字の骨組み。名前はすぐに出し、値、小さな行、小さな推移の場所だけを、淡い形で示す。
 *
 * 枠と行の高さは `StatTiles` と同じで、数字が出ても、下の節が動かない。
 * 飾りなので、読み込み中であることは、置く側が読み上げに伝える。
 *
 * @param labels 並べる数字の名前。
 */
export function StatTilesSkeleton({ labels }: { labels: readonly string[] }) {
  return (
    <div className={gridClass(labels.length)}>
      {labels.map((label, index) => {
        const widths = SKELETON_WIDTHS[index];
        const wave = waveAt(index / (labels.length - 1));
        return (
          <div key={label} className={tileClass(labels.length)}>
            <span className={LABEL_ROW}>
              <WrappedText text={label} />
            </span>
            <div className={cn(VALUE_ROW, "flex h-8 items-center")}>
              <Skeleton className={cn("h-6", widths?.value)} style={wave} />
            </div>
            <div className={cn(DETAIL_ROW, "flex items-center")}>
              <Skeleton className={cn("h-3", widths?.detail)} style={wave} />
            </div>
            <div className={cn(SPARKLINE_ROW, "flex items-end")}>
              <Skeleton className="h-0.5 w-full" style={wave} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * 画面の上に大きく並べる数字。1つを選ぶと、その数の推移が、下のグラフに出る。
 *
 * 数字は1つの枠に収め、細い線で区切る。広い幅では1行にすべて、狭い幅では1行に2つずつ並ぶ。3つなら、狭い幅の3つ目は、2列の幅にする。
 * 1つの数字は、名前、値、値の下の小さな行、小さな推移からなる。数字は、同じ行の数字どうしで、上下の位置をそろえる(`subgrid`)。名前が折り返しても、値が動かない。
 * 小さな行と小さな推移は、なくても高さを残す。期間を替えたときに、下の節が動かないようにするため。
 * ラジオの組で、Tab の止まり先は1つ、矢印キーで移ると、その数字を選ぶ。読み上げの名前は、名前と値と小さな行である。
 * 選んだ数字には、淡い地を敷く。地は、選んだ数字へ滑って移る(`SELECTION_SLIDE`)。小さな推移は、選んだものだけアクセント色にする。
 * 値は文字として選べるように戻す(ラジオは既定で選べない)。
 *
 * @param tiles 大きな数字。
 * @param selected 選んでいる数字の鍵。
 * @param onSelect 数字が選ばれたときに呼ぶ関数。
 */
export function StatTiles({
  tiles,
  selected,
  onSelect,
}: {
  tiles: readonly StatTile[];
  selected: TrendMetricId;
  onSelect: (metric: TrendMetricId) => void;
}) {
  // 地の layoutId をこの部品の中に閉じ込める。ほかの部品の layoutId と取り合わないため。
  const layoutGroupId = useId();
  return (
    <LayoutGroup id={layoutGroupId}>
      <RadioGroup
        value={selected}
        onValueChange={trendMetricChangeHandler(onSelect)}
        aria-label="推移に出す数字"
        className={gridClass(tiles.length)}
      >
        {tiles.map((tile) => (
          <RadioGroupItem
            key={tile.id}
            value={tile.id}
            aria-label={tileName(tile)}
            // 地は、isolate の中の -z-10 に置く。数字の背景(地の色)の上、文字の下になる。
            className={cn(
              tileClass(tiles.length),
              "relative isolate outline-none select-text focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset",
            )}
          >
            {selected === tile.id && (
              <m.span
                layoutId="stat-tile-ground"
                aria-hidden="true"
                transition={SELECTION_SLIDE}
                className="pointer-events-none absolute inset-0 -z-10 bg-muted-foreground/10"
              />
            )}
            <span className={LABEL_ROW}>
              <WrappedText text={tile.label} />
            </span>
            <span className={VALUE_ROW}>
              <ValueText value={tile.value} />
            </span>
            {/* 小さな行がなくても、行の高さは残す。中身がないので、読み上げからは外す(名前は、枠が持つ)。 */}
            <span className={DETAIL_ROW}>
              {tile.detail !== undefined && <WrappedText text={tile.detail} />}
            </span>
            <TileSparkline
              sparkline={tile.sparkline}
              selected={selected === tile.id}
            />
          </RadioGroupItem>
        ))}
      </RadioGroup>
    </LayoutGroup>
  );
}
