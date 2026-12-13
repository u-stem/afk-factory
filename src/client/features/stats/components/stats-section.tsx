import { type ReactNode, useId } from "react";

/**
 * 統計の画面の節。控えめな見出しと、その下の区切り線の下に、中身を置く。
 *
 * 見出しと線の形は、プロダクトの設定の画面の節と同じにする(docs/ui/products.md の「場所と画面」)。
 * 線の下の余白は取らない。中身(グラフ、明細の行)が、自分で上の余白を持つ。
 */
export function StatsSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="mt-9">
      <h2
        id={headingId}
        className="mb-1 text-[13px] font-semibold text-muted-foreground"
      >
        {title}
      </h2>
      <div className="border-t border-border">{children}</div>
    </section>
  );
}
