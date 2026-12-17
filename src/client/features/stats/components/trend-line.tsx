import {
  areaPath,
  linePath,
  slotCenter,
} from "@/client/features/stats/lib/line-shape";
import type { TrendModel } from "@/client/features/stats/lib/stats-chart";
import { cn } from "@/client/lib/utils";

/**
 * 折れ線の、線と、塗りと、点と、選んだ区切りの縦線。
 *
 * 線と塗りは、`viewBox="0 0 100 100"` を枠いっぱいに引き伸ばした SVG で描く。線の太さは、引き伸ばしで変わらない(`vector-effect`)。
 * 点と縦線は、引き伸ばすと潰れるので、枠に重ねた HTML で描く。位置は、グラフの幅と高さに対する割合で置く。
 * 値のない区切りは、線を切り、点を置かない。0 には描かない。1点だけの並びは、線を引かずに、点だけを置く。
 * 選んだ区切りには、縦線を引く。その区切りに点があれば、点を大きくして、地の色の輪を付ける。
 * 区切りを選ぶ枠の上に重ねるので、指す操作は受けない。
 *
 * @param model 折れ線のグラフの形。
 * @param selected 選んでいる区切りの位置。何も選んでいなければ undefined。
 */
export function TrendLine({
  model,
  selected,
}: {
  model: Extract<TrendModel, { form: "line" }>;
  selected: number | undefined;
}) {
  const count = model.points.length;
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0">
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="absolute inset-0 size-full overflow-visible"
      >
        {model.segments.map((segment) => {
          const line = linePath(segment);
          const area = areaPath(segment);
          if (line === undefined || area === undefined) return null;
          return (
            <g key={segment.map((point) => point.index).join(",")}>
              <path d={area} className="fill-primary/15" />
              <path
                d={line}
                fill="none"
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
                className="stroke-primary"
              />
            </g>
          );
        })}
      </svg>
      {selected !== undefined && (
        <div
          className="absolute inset-y-0 w-px -translate-x-1/2 bg-muted-foreground/40"
          style={{ left: `${slotCenter(selected, count)}%` }}
        />
      )}
      {model.points.map((point) =>
        point === undefined ? null : (
          <span
            key={point.index}
            className={cn(
              "absolute -translate-1/2 rounded-full bg-primary",
              selected === point.index
                ? "size-[7px] ring-2 ring-background"
                : "size-[5px]",
            )}
            style={{ left: `${point.x}%`, top: `${point.y}%` }}
          />
        ),
      )}
    </div>
  );
}
