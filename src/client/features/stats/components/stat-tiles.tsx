import { Phrases } from "@/client/components/phrases";
import type { StatValue } from "@/client/features/stats/lib/stat-format";
import type { StatTile } from "@/client/features/stats/lib/stats-view";
import { cn } from "@/client/lib/utils";

// 数は大きく、単位は小さく控えめにする。出せない数字の印は、控えめな色の細い字にする。
// 単位の後ろに続く数との間は、単位の右の余白で空ける。
function ValueText({ value }: { value: StatValue }) {
  return value.map((part, index) => {
    switch (part.kind) {
      case "unit":
        return (
          <span
            key={index}
            className="mr-1.5 ml-0.5 text-[15px] font-medium text-muted-foreground last:mr-0"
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

/**
 * 画面の上に大きく並べる数字。名前、値、値の下の小さな行を、1つの数字ごとに置く。
 *
 * 数字は1つの枠に収め、細い線で区切る。広い幅では1行に4つ、狭い幅では2行に2つずつ並ぶ。
 * 名前と値と小さな行は、同じ行の数字どうしで、上下の位置をそろえる(`subgrid`)。名前が折り返しても、値が動かない。
 * 小さな行は、なくても高さを残す。期間を替えたときに、下の節が動かないようにするため。
 * 名前と数を2行に分ける小さな行(`stackedDetail`)は、どの幅でも2行分の高さを残す。数が出る期間と出ない期間で、高さが替わらないようにするため。
 */
export function StatTiles({ tiles }: { tiles: readonly StatTile[] }) {
  return (
    // 線は、枠の背景と、数字の間の隙間(1px)で引く。数字の背景は地の色にして、隙間だけに枠の色を見せる。
    // 背景は、枠の線の内側だけに塗る。線の下にも塗ると、線だけ濃く(ダークでは明るく)重なるため。
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border bg-clip-padding @2xl:grid-cols-4">
      {tiles.map((tile) => (
        <div
          key={tile.id}
          className="grid row-span-3 grid-rows-subgrid gap-y-0 bg-background px-4 py-4"
        >
          <dt className="text-[13px] leading-snug text-muted-foreground">
            <Phrases text={tile.label} />
          </dt>
          <dd className="mt-2 text-2xl leading-8 font-semibold tracking-tight tabular-nums">
            <ValueText value={tile.value} />
          </dd>
          {/* 小さな行がなくても、行の高さは残す。中身がないので、読み上げからは外す。 */}
          <dd
            aria-hidden={tile.detail === undefined ? true : undefined}
            className={cn(
              "mt-0.5 min-h-5 text-[13px] leading-5 text-muted-foreground tabular-nums",
              tile.stackedDetail && "min-h-10 whitespace-pre-line",
            )}
          >
            {tile.detail}
          </dd>
        </div>
      ))}
    </dl>
  );
}
