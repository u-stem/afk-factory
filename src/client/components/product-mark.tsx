import { productInitial } from "@/client/lib/product-initial";
import { cn } from "@/client/lib/utils";

// 置く場所ごとの、大きさと、選ばれていないときの色。
const PLACE_CLASS = {
  // サイドバーの項目。見本の 18px で描き、外へ 1px ずつはみ出させる。
  // 場所はほかの項目のアイコン(16px)と同じだけ取り、名前の左端を揃えるため。
  // 畳んだサイドバーでは、アイコンと同じ 16px の枠にし、同じ縦の軸に置く。大きさの変化は、ボタンの大きさの変化と一緒に動かす。
  // 文字と枠の濃さは docs/ui/sidebar.md の「プロダクトの印」に従う。
  sidebar: {
    size: "-m-px size-[18px] rounded-[5px] text-[11px] transition-[width,height,margin,border-radius,font-size] group-data-[collapsible=icon]:m-0 group-data-[collapsible=icon]:size-4 group-data-[collapsible=icon]:rounded-[4px] group-data-[collapsible=icon]:text-[10px]",
    idle: "border-sidebar-foreground/30 bg-background text-sidebar-foreground",
  },
  // プロダクトの選択欄。大きさはサイドバーと同じにし、色は隣のアイコンと同じく控えめにする。
  select: {
    size: "-m-px size-[18px] rounded-[5px] text-[11px]",
    idle: "border-border bg-background text-muted-foreground",
  },
  // 作業項目の一覧の行。名前の代わりに、印だけを出す(名前は読み上げに残す)。
  list: {
    size: "size-[18px] rounded-[5px] text-[10.5px]",
    idle: "border-border bg-background text-muted-foreground",
  },
  // ⌘K の項目。ほかの項目のアイコン(20px)と同じ大きさにし、色は隣のアイコンと同じく控えめにする。
  palette: {
    size: "size-5 rounded-[5px] text-[12px]",
    idle: "border-border bg-background text-muted-foreground",
  },
} as const;

/**
 * プロダクトの印。名前の最初の1文字を、小さな角丸の枠に入れる。
 *
 * サイドバーの項目(畳んだときのアイコンにもなる)、⌘K、プロダクトの選択欄、作業項目の一覧の行で使う。
 * 一覧の行では、名前の代わりに印だけを出し、題の幅を広く取る。サイドバーの同じ印が、名前を言う。
 * 詳細の属性には置かない。すぐ隣の名前の最初の1字と同じことを言うため。
 * 印は飾りとして読み上げから外す。名前は、置く側が、隣に文字か、読み上げだけの文字で出す。選ばれているときは、アクセント色で塗る。
 * `place` は置く場所で、大きさと、選ばれていないときの色を決める。
 * 色の遷移は付けない。テーマやアクセント色を替えたときに、印だけ遅れて色が変わるため(色のちらつき)。
 */
export function ProductMark({
  name,
  active = false,
  place,
}: {
  name: string;
  active?: boolean;
  place: keyof typeof PLACE_CLASS;
}) {
  const style = PLACE_CLASS[place];
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid shrink-0 place-items-center border leading-none font-semibold",
        style.size,
        active
          ? "border-primary bg-primary text-primary-foreground"
          : style.idle,
      )}
    >
      {productInitial(name)}
    </span>
  );
}
