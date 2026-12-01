import type { ReactNode } from "react";
import { useDocumentTitle } from "@/client/hooks/use-document-title";

/**
 * 画面の本文の枠と見出し。どの画面も同じ配置にするために使う。
 *
 * 読みやすい幅に収めた列を中央に置き、広い画面で片側だけが空かないようにする。
 * 日本語は文節で折り返し、1 文字だけが次の行に落ちるのを防ぐ(`lang="ja"` が前提)。
 * 中の行の組み方は、サイドバーの開閉で変わる本文の幅に合わせられるよう、コンテナクエリの基準にする。
 *
 * 見出しは、画面を移ったあとにフォーカスを受け取る。そのため `tabIndex={-1}` を付けている。
 *
 * @param title 画面の見出し(h1)。タブのタイトルにも使う。長いときは折り返す。
 * @param description 見出しの下に置く一文。リンクを含めてもよい。
 * @param children 見出しより下の本文。
 */
export function Page({
  title,
  description,
  children,
}: {
  title: string;
  description: ReactNode;
  children?: ReactNode;
}) {
  useDocumentTitle(title);

  return (
    <div className="@container mx-auto w-full max-w-4xl px-5 pt-2 pb-12 [word-break:auto-phrase] md:px-12">
      {/* 区切りのない長い文字列(URL など)も、枠からはみ出さずに折り返す。 */}
      <h1
        tabIndex={-1}
        className="text-[28px] leading-tight font-bold tracking-tight [overflow-wrap:anywhere] focus:outline-none"
      >
        {title}
      </h1>
      <p className="mt-1.5 text-muted-foreground">{description}</p>
      {children}
    </div>
  );
}
