import { Link, type LinkOptions, useRouter } from "@tanstack/react-router";
import { LayoutGroup, m } from "motion/react";
import { useId } from "react";

import { SELECTION_SLIDE } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/**
 * タブの1つ。`link` は、そのタブの画面への行き先で、`linkOptions` で作る。
 * `count` は、名前の後ろに添える数。省くと、名前だけを出す。
 * `mark` は、名前の後ろに付ける小さな点の、読み上げの文。省くと、点を付けない。
 */
export type PageTab = {
  readonly label: string;
  readonly link: LinkOptions;
  readonly count?: number | undefined;
  readonly mark?: string | undefined;
};

/**
 * ページの見出しの下に置くタブの並び。タブは、画面を移るリンクである。
 *
 * 作業項目の詳細(説明、状況、作業ログ)、作業項目の一覧(要対応、自動、保留、終了)、設定(全般、エージェント、GitHub、通知、MCP)、統計(PR、レビューなど)で使う。タブは2つ以上で、それぞれ同じページの子のルートにする。
 * 名前の後ろに、数を添えられる(`PageTab` の `count`)。数の代わりに、小さな点も付けられる(`mark`)。
 * タブをまたいで残る、ページの枠に置く。
 * 選ばれているタブの下線は、選んだタブへ滑って移る。
 * ほかの対象のページへ移ったときは、画面の移動と同じく、下線を滑らせない。
 * そのときは枠ごと作り直される(`key`)ので、`LayoutGroup` の `id`(`useId`)も替わり、前の下線と結び付かない。
 * 選ばれているタブは、ほかのどのタブから移ってきたときにも、フォーカスを受ける。キーボードで、タブの並びから離れないようにするため。
 *
 * @param label 並びの読み上げの名前。
 * @param tabs タブの並び。
 * @param current 選ばれているタブの位置(`tabs` の添字)。
 */
export function PageTabs({
  label,
  tabs,
  current,
}: {
  label: string;
  tabs: readonly PageTab[];
  current: number;
}) {
  const router = useRouter();
  // 下線の layoutId をこの部品の中に閉じ込める。ほかの部品の layoutId と取り合わないため。
  const layoutGroupId = useId();

  return (
    <LayoutGroup id={layoutGroupId}>
      <nav aria-label={label} className="border-b border-border">
        {/* 最初のタブの文字を、見出しの左端に揃えるため。押せる範囲と地は、その分だけ左へはみ出す。 */}
        {/* 狭い幅では、タブの間を空けない。統計の6つのタブを、幅 375 の1行に収めるため。 */}
        <ul className="-mb-px -ml-3 flex sm:gap-1">
          {tabs.map((tab, index) => {
            const selected = index === current;
            // 選ばれているタブがフォーカスを受ける、移る前の画面。ほかのタブすべてで、空白で区切る(`decideArrivalFocus`)。
            const arrivalFrom = selected
              ? tabs
                  .filter((_, otherIndex) => otherIndex !== index)
                  .map((other) => router.buildLocation(other.link).pathname)
                  .join(" ")
              : undefined;
            return (
              <li key={index}>
                <Link
                  {...tab.link}
                  // 既定の前方一致では、子のタブを開いているときに最初のタブも選ばれた扱いになるため、完全一致にする。
                  // 終了のタブの件数(`?limit=`)が URL にあっても選ばれた扱いにするため、検索の部分は比べない。
                  activeOptions={{ exact: true, includeSearch: false }}
                  // 選ばれているかは、位置ではなく、描いているタブ(`current`)で決め、自分で付ける。移る先の読み込みを待つ間は、前のタブの本文が出ているため。
                  aria-current={selected ? "page" : undefined}
                  data-arrival-focus={arrivalFrom}
                  className={cn(
                    "group relative inline-flex h-10 items-center text-sm font-medium outline-none transition-colors",
                    selected
                      ? "text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {/* 地と焦点の輪は、タブの高さいっぱいではなく、文字の周りの角丸の面に出す。 */}
                  <span className="rounded-md px-3 py-1.5 transition-colors group-hover:bg-accent/60 group-focus-visible:ring-[3px] group-focus-visible:ring-ring/50 group-focus-visible:ring-inset">
                    {tab.label}
                    {/* 数は、枠も地も付けず、控えめな色の数字だけを名前の後ろに置く。 */}
                    {/* `tabular-nums` で、数が変わっても桁の幅をそろえる。読み上げでは「件」を添える。 */}
                    {tab.count !== undefined && (
                      <span className="ml-1.5 text-muted-foreground tabular-nums">
                        {tab.count}
                        <span className="sr-only">件</span>
                      </span>
                    )}
                    {/* 点は、目に見える印で、読み上げには文を添える。 */}
                    {tab.mark !== undefined && (
                      <>
                        {" "}
                        <span
                          aria-hidden="true"
                          className="inline-block size-1.5 rounded-full bg-primary align-middle"
                        />
                        <span className="sr-only">{tab.mark}</span>
                      </>
                    )}
                  </span>
                  {selected && (
                    <m.span
                      layoutId="page-tab-underline"
                      aria-hidden="true"
                      transition={SELECTION_SLIDE}
                      // 角の丸みは style に書く。className の値は、下線の伸び縮みで歪む。
                      style={{ borderRadius: 1 }}
                      className="pointer-events-none absolute inset-x-3 bottom-0 h-0.5 bg-foreground"
                    />
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </LayoutGroup>
  );
}
