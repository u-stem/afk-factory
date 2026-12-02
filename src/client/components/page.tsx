import type { ReactNode } from "react";
import { Phrases } from "@/client/components/phrases";
import { useDocumentTitle } from "@/client/hooks/use-document-title";

/**
 * 画面の本文の枠と見出し。どの画面も同じ配置にするために使う。
 *
 * 読みやすい幅に収めた列を中央に置き、広い画面で片側だけが空かないようにする。
 * 見出しと文字列の説明は、文節の切れ目でだけ改行する。
 * 中の行の組み方は、サイドバーの開閉で変わる本文の幅に合わせられるよう、コンテナクエリの基準にする。
 *
 * 見出しは、画面を移ったあとにフォーカスを受け取る。そのため `tabIndex={-1}` を付けている。
 *
 * @param breadcrumb 見出しの上に置く、上の階層へのパンくず。
 * @param title 画面の見出し(h1)。タブのタイトルにも使う。長いときは折り返す。
 * @param description 見出しの下に置く一文。リンクを含めてもよい。
 * @param actions 見出しの右に置く、その画面の主な操作。中身に関係なく、同じ場所に出す。
 * @param children 見出しより下の本文。
 */
export function Page({
  breadcrumb,
  title,
  description,
  actions,
  children,
}: {
  breadcrumb?: ReactNode;
  title: string;
  description: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  useDocumentTitle(title);

  return (
    <div className="@container mx-auto w-full max-w-4xl px-5 pt-2 pb-12 md:px-12">
      {breadcrumb !== undefined && <div className="mb-3">{breadcrumb}</div>}
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <h1
            tabIndex={-1}
            className="text-[28px] leading-tight font-bold tracking-tight text-pretty focus:outline-none"
          >
            <Phrases text={title} />
          </h1>
          <p className="mt-1.5 text-pretty text-muted-foreground">
            {typeof description === "string" ? (
              <Phrases text={description} />
            ) : (
              description
            )}
          </p>
        </div>
        {actions !== undefined && (
          <div className="flex shrink-0 gap-2">{actions}</div>
        )}
      </div>
      {children}
    </div>
  );
}
