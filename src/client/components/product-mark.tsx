import { productInitial } from "@/client/lib/product-initial";
import { cn } from "@/client/lib/utils";

// 置く場所ごとの大きさ。
const SIZE_CLASS = {
  // サイドバーの項目と、プロダクトの選択欄。見本の 18px で描き、外へ 1px ずつはみ出させる。
  // 場所はほかの項目のアイコン(16px)と同じだけ取り、名前の左端を揃えるため。
  sm: "-m-px size-[18px] rounded-[5px] text-[10px]",
  // ⌘K の項目。ほかの項目のアイコン(20px)と同じ大きさにする。
  md: "size-5 rounded-[5px] text-[11px]",
} as const;

/**
 * プロダクトの印。名前の最初の1文字を、小さな角丸の枠に入れる。
 *
 * サイドバーの項目(畳んだときのアイコンにもなる)、⌘K、プロダクトの選択欄で使う。並んだ項目の頭を揃える目印であるため。
 * 作業項目の一覧の行と詳細の属性には置かない。すぐ隣の名前の最初の1字と同じことを言うため。
 * 名前は隣に文字で出すので、印は飾りとして読み上げから外す。選ばれているときは、アクセント色で塗る。
 * 色の遷移は付けない。テーマやアクセント色を替えたときに、印だけ遅れて色が変わるため(色のちらつき)。
 */
export function ProductMark({
  name,
  active = false,
  size,
}: {
  name: string;
  active?: boolean;
  size: keyof typeof SIZE_CLASS;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid shrink-0 place-items-center border leading-none font-semibold",
        SIZE_CLASS[size],
        active
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border bg-background text-muted-foreground",
      )}
    >
      {productInitial(name)}
    </span>
  );
}
