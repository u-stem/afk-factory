import { productInitial } from "@/client/lib/product-initial";
import { cn } from "@/client/lib/utils";

// 置く場所ごとの大きさ。
const SIZE_CLASS = {
  // サイドバーの項目。見本の 18px で描き、外へ 1px ずつはみ出させる。
  // 場所はほかの項目のアイコン(16px)と同じだけ取り、名前の左端を揃えるため。
  sm: "-m-px size-[18px] rounded-[5px] text-[10px]",
  // ⌘K の項目。ほかの項目のアイコン(20px)と同じ大きさにする。
  md: "size-5 rounded-[5px] text-[11px]",
  // 設定の画面の見出しの左。
  lg: "size-10 rounded-[10px] text-lg",
} as const;

/**
 * プロダクトの印。名前の最初の1文字を、小さな角丸の枠に入れる。
 *
 * サイドバーの項目(畳んだときのアイコンにもなる)、⌘K、設定の画面の見出しで使う。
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
