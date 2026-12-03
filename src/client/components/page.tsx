import type { ReactNode } from "react";
import { createPortal } from "react-dom";

import { BackLink } from "@/client/components/back-link";
import { useHeaderSlot } from "@/client/components/header-slot";
import {
  type PageCommandGroup,
  useProvidePageCommands,
} from "@/client/components/page-commands";
import { Phrases } from "@/client/components/phrases";
import { useDocumentTitle } from "@/client/hooks/use-document-title";
import type { ScreenLink } from "@/client/lib/back-target";

/**
 * 画面の本文の枠と見出し。どの画面も同じ配置にするために使う。
 *
 * 読みやすい幅に収めた列を中央に置き、広い画面で片側だけが空かないようにする。
 * 見出しと文字列の説明は、文節の切れ目でだけ改行する。
 * 中の行の組み方は、サイドバーの開閉で変わる本文の幅に合わせられるよう、コンテナクエリの基準にする。
 *
 * 見出しは、画面を移ったあとに、ほかに受ける要素(`data-arrival-focus`)がなければフォーカスを受け取る。そのため `tabIndex={-1}` を付けている。
 *
 * `aside` を渡すと、広い幅では見出しと本文の右に、幅の決まった欄として並べる。
 * 狭い幅では見出しの下に置き、区切り線を引いてから本文を始める。
 * 読み上げの順は、どちらの幅でも見出し、`aside`、本文になる。
 *
 * `back` を渡すと、アプリの枠の上の帯の左端に「戻る」(`BackLink`)を、ポータルで描く。
 * `toolbar` を渡すと、上の帯の右端に、ポータルで描く。
 * どちらも中身は画面の部品の木に残るので、状態とイベントは画面の部品が持つ。
 * 読み上げの順は、帯、見出し、本文になる。
 *
 * `commands` を渡すと、⌘K のコマンドパレットに、この画面だけのコマンドを足す。画面を離れると消える。
 *
 * @param back 「戻る」が、直前の画面がわからないとき(直接開いたときなど)に移る、上の階層の行き先と名前。省くと「戻る」を置かない。
 * @param leading 見出しの左に添える、画面の対象の印(プロダクトの頭文字など)。飾りとして扱い、読み上げには見出しだけを届ける。
 * @param title 画面の見出し(h1)。タブのタイトルにも使う。長いときは折り返す。
 * @param description 見出しの下に置く一文。リンクを含めてもよい。省くと、見出しの下に何も置かない。
 * @param actions 見出しの右に置く、その画面の主な操作。中身に関係なく、同じ場所に出す。
 * @param aside 画面の対象の属性など、本文の横に添える欄。
 * @param toolbar 上の帯の右端に置く、画面の対象全体への操作。広い幅でも狭い幅でも、同じ場所に出す。
 * @param commands コマンドパレットに足す、この画面のコマンド。`useMemo` で保ったものを渡す。
 * @param children 見出しより下の本文。`aside` があるときは、上の余白を `Page` が付けるので、`children` の側では付けない。
 */
export function Page({
  back,
  leading,
  title,
  description,
  actions,
  aside,
  toolbar,
  commands,
  children,
}: {
  back?: ScreenLink;
  leading?: ReactNode;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  aside?: ReactNode;
  toolbar?: ReactNode;
  commands?: PageCommandGroup;
  children?: ReactNode;
}) {
  useDocumentTitle(title);
  const startSlot = useHeaderSlot("start");
  const endSlot = useHeaderSlot("end");
  useProvidePageCommands(commands);

  const heading = (
    <h1
      tabIndex={-1}
      className="text-[28px] leading-tight font-bold tracking-tight text-pretty focus:outline-none"
    >
      <Phrases text={title} />
    </h1>
  );

  return (
    // 列の幅は、ほかの画面と同じ枠の中で分ける。画面を移っても、見出しの左端が動かないようにするため。
    <div className="@container mx-auto w-full max-w-4xl px-5 pt-2 pb-12 md:px-12">
      {/* 置き場がまだ無い描画でも、「戻る」と操作が遅れて現れない理由は `HeaderSlotProvider` にある。 */}
      {back !== undefined &&
        startSlot !== null &&
        createPortal(<BackLink parent={back} />, startSlot)}
      {toolbar !== undefined &&
        endSlot !== null &&
        createPortal(toolbar, endSlot)}
      {/* 欄が見出しより高くなっても、見出しと本文の間を空けないよう、余りの高さは本文の行に回す。 */}
      <div
        className={
          aside === undefined
            ? undefined
            : "@3xl:grid @3xl:grid-cols-[minmax(0,1fr)_15rem] @3xl:grid-rows-[auto_1fr] @3xl:gap-x-10"
        }
      >
        <div className="flex items-start gap-4">
          <div className="min-w-0 flex-1">
            {/* 印がない画面の組み方は変えない。印があるときだけ、印と見出しを横に並べる。 */}
            {leading === undefined ? (
              heading
            ) : (
              <div className="flex items-center gap-3.5">
                {leading}
                <div className="min-w-0 flex-1">{heading}</div>
              </div>
            )}
            {description !== undefined && (
              <p className="mt-1.5 text-pretty text-muted-foreground">
                {typeof description === "string" ? (
                  <Phrases text={description} />
                ) : (
                  description
                )}
              </p>
            )}
          </div>
          {actions !== undefined && (
            <div className="flex shrink-0 gap-2">{actions}</div>
          )}
        </div>
        {aside !== undefined && (
          // 広い幅では、上端を見出しにそろえ、本文の列との境に縦の線を引く。
          // 中身は線の内側で、スクロールしても見える位置に留める。
          // 中身の最初の行は見出しの1行目より低いので、少し下げて、縦の中央をそろえる。
          <div className="mt-6 border-b border-border pb-6 @3xl:col-start-2 @3xl:row-span-2 @3xl:row-start-1 @3xl:mt-0 @3xl:border-b-0 @3xl:border-l @3xl:pb-0 @3xl:pl-6">
            <div className="@3xl:sticky @3xl:top-6 @3xl:mt-1">{aside}</div>
          </div>
        )}
        <div
          className={aside === undefined ? undefined : "mt-6 @3xl:col-start-1"}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
