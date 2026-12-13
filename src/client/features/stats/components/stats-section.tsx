import { type ReactNode, useId } from "react";

import { cn } from "@/client/lib/utils";

/**
 * 統計の画面の節。控えめな見出しと、その下の区切り線の下に、中身を置く。
 *
 * 見出しと線の形は、プロダクトの設定の画面の節と同じにする(docs/ui/products.md の「場所と画面」)。
 */
export function StatsSection({
  title,
  flush = false,
  children,
}: {
  title: string;
  /** true なら、線の下の余白を取らない。中身が、自分で上の余白を持つとき(`SettingRow`)に使う。 */
  flush?: boolean;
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
      <div className={cn("border-t border-border", !flush && "pt-6")}>
        {children}
      </div>
    </section>
  );
}
