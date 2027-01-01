import { createContext, type ReactNode, use, useId } from "react";

import { WrappedText } from "@/client/components/wrapped-text";

/**
 * 次に置く見出しの段(`<h2>` なら 2)。箱と行の見出しは、この段で描く。
 *
 * 画面の見出しのすぐ下に箱を置く画面では、2から始まる。ページの名前の下に箱を置く画面は、3を渡す。段を飛ばさず、読み上げで見出しをたどれるようにするため。
 */
export const SettingHeadingLevel = createContext<2 | 3 | 4>(2);

/** 箱を縦に並べる列のクラス。行の右端の操作が、名前から離れすぎないよう、幅を抑える。 */
export const SETTING_COLUMN = "max-w-[45rem] min-w-0";

/**
 * 設定の画面の、行のまとまり。見出しの下に、行(`SettingRow`)を並べた箱を置く。
 *
 * 行どうしは、行が引く線で区切る。行は、箱の直下に並べる(最初の行は、上の線を引かないため)。
 * 行の組み方は、箱の幅で決める。箱を、コンテナクエリの基準にする。
 *
 * @param title 見出し。箱の中の行に共通することを、短い名詞で書く。箱の名前が、ページか、ただ1つの行の名前と重なるときは省く。
 * @param description 見出しの下に添える文。どの行にも当てはまることだけを書く。
 * @param descriptionId 見出しの下の文に付ける ID。操作の部品の `aria-describedby` に結ぶため。
 * @param footer 箱の下に添える文。行の値を合わせて分かること(合計など)を書く。
 * @param children 行の並び。
 */
export function SettingGroup({
  title,
  description,
  descriptionId,
  footer,
  children,
}: {
  title?: string;
  description?: string;
  descriptionId?: string;
  footer?: string | undefined;
  children: ReactNode;
}) {
  const titleId = useId();
  const level = use(SettingHeadingLevel);
  const Heading = `h${level}` as const;
  return (
    <section
      aria-labelledby={title === undefined ? undefined : titleId}
      className="not-first:mt-9"
    >
      {title !== undefined && (
        <Heading
          id={titleId}
          className="text-note font-semibold text-muted-foreground"
        >
          {title}
        </Heading>
      )}
      {description !== undefined && (
        <p
          id={descriptionId}
          className="mt-1 text-note text-pretty text-muted-foreground"
        >
          <WrappedText text={description} />
        </p>
      )}
      <div className="@container not-first:mt-2 rounded-xl border border-border">
        {/* 見出しのない箱では、行の名前が、箱の見出しの段に来る。 */}
        <SettingHeadingLevel
          value={title === undefined ? level : level === 2 ? 3 : 4}
        >
          {children}
        </SettingHeadingLevel>
      </div>
      {footer !== undefined && (
        <p className="mt-2 text-note text-pretty text-muted-foreground tabular-nums">
          <WrappedText text={footer} />
        </p>
      )}
    </section>
  );
}
