import { type ReactNode, useId } from "react";

import { Phrases } from "@/client/components/phrases";

/**
 * 設定の画面の、行のまとまり。見出しの下に、行(`SettingRow`)を並べた箱を置く。
 *
 * 行どうしは、行が引く線で区切る。行は、箱の直下に並べる(最初の行は、上の線を引かないため)。
 * 行の組み方は、箱の幅で決める。箱を、コンテナクエリの基準にする。
 *
 * @param title 見出し。箱の中の行に共通することを、短い名詞で書く。まとまりが1つだけのページでは省く。ページの名前と重なるため。
 * @param description 見出しの下に添える文。どの行にも当てはまることだけを書く。
 * @param footer 箱の下に添える文。行の値を合わせて分かること(合計など)を書く。
 * @param children 行の並び。
 */
export function SettingGroup({
  title,
  description,
  footer,
  children,
}: {
  title?: string;
  description?: string;
  footer?: string | undefined;
  children: ReactNode;
}) {
  const titleId = useId();
  return (
    <section
      aria-labelledby={title === undefined ? undefined : titleId}
      className="not-first:mt-9"
    >
      {title !== undefined && (
        <h3
          id={titleId}
          className="text-note font-semibold text-muted-foreground"
        >
          {title}
        </h3>
      )}
      {description !== undefined && (
        <p className="mt-1 text-note text-pretty text-muted-foreground">
          <Phrases text={description} />
        </p>
      )}
      <div className="@container not-first:mt-2 rounded-xl border border-border">
        {children}
      </div>
      {footer !== undefined && (
        <p className="mt-2 text-note text-pretty text-muted-foreground tabular-nums">
          <Phrases text={footer} />
        </p>
      )}
    </section>
  );
}
