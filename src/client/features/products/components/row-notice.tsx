import type { LucideIcon } from "lucide-react";
import { type ReactNode, useId } from "react";

import { Phrases } from "@/client/components/phrases";
import { cn } from "@/client/lib/utils";

// 帯の地。ライトでも帯と分かり、ダークで重く見えない濃さにする(docs/ui/products.md の「行の下の表示」)。
// 帯の後に続ける知らせ(`RowAlert`)も、同じ地にする。
const NOTICE_SURFACE = "bg-muted/50";

/**
 * 一覧の行の中に、幅いっぱいで置く帯。行に付く、判断が要ることを出す。行の中で最後に置く。
 * 開閉する行だけは、開いた中の先頭に置く。先に判断することを、読むだけの中身より上に出すため。
 *
 * 角丸の箱を入れ子にせず、上の区切り線と淡い地で、行の中身と分ける。
 * 注意は色で示さない。アイコンと見出しの文で伝える(docs/ui/principles.md の「色」)。
 * アイコンは行のアイコンと同じ列に、見出し、本文、操作は行の名前の左端に揃える。本文の並びの黒丸も、そこに揃える。
 * `subject` は、帯が付く対象の名前(リポジトリの `owner/name`)。読み上げの名前の頭に足し、行が何本並んでも帯を見分けられるようにする。
 * `actions` には、`sm` の操作のボタン(`RowActionButton`)を並べる。強い操作を1つだけ、先頭に置く。並びの順で、強さを伝える。
 */
export function RowNotice({
  icon: Icon,
  subject,
  title,
  children,
  actions,
}: {
  icon: LucideIcon;
  subject: string;
  title: string;
  children: ReactNode;
  actions: ReactNode;
}) {
  const subjectId = useId();
  const titleId = useId();
  return (
    // 左右の余白とアイコンの後の隙間は、行(RowListItem)の中身と揃える。
    // 中の文は `Phrases` を通すので、包む側で `text-pretty` を付ける。
    <div
      role="group"
      aria-labelledby={`${subjectId} ${titleId}`}
      className={cn(
        "flex gap-3 border-t border-border px-4 py-3 text-[13px] leading-5 text-pretty",
        NOTICE_SURFACE,
      )}
    >
      <span id={subjectId} className="sr-only">
        {subject}
      </span>
      {/* 見出しの1行目の高さ(20px)の中央に置く。 */}
      <Icon
        aria-hidden="true"
        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
      />
      <div className="min-w-0 flex-1">
        <p id={titleId} className="font-medium">
          <Phrases text={title} />
        </p>
        <div className="mt-2">{children}</div>
        {/* スマホでは、操作のボタンが出ない(`RowActionButton`)。空なら、間も取らない。 */}
        <div className="mt-3 flex flex-wrap items-center gap-2 empty:hidden">
          {actions}
        </div>
      </div>
    </div>
  );
}

/**
 * 行の下の1つの表示(CI の表示など)の最後に置く、読み上げの領域(`role="alert"`)。操作に失敗した理由などを出す。
 *
 * 読み上げの領域は、文の前から置いておく。文がないときは、場所を取らない。
 * 帯や1行の小さな文が替わっても残るよう、それらの外(`StateSwap` の外)に置く。
 * `afterNotice` が真なら、帯の続きとして、帯と同じ地で出す。帯を行の最後に置く決まりを崩さないため。
 * 後に別の表示の帯が続くときは、その帯より上に来る。帯を最後に置く決まりが先である(docs/ui/products.md の「行の下の表示」)。
 * 文は、行の名前の左端に揃える。
 */
export function RowAlert({
  message,
  afterNotice,
}: {
  message: string | undefined;
  afterNotice: boolean;
}) {
  return (
    <p
      role="alert"
      className={cn(
        "pr-4 pl-11 text-[13px] leading-5 text-pretty text-destructive",
        // 帯の下の余白(12px)と、1行の小さな文の下の余白(8px)が、文の上の隙間になる。
        message !== undefined &&
          (afterNotice ? [NOTICE_SURFACE, "pb-3"] : "pb-2"),
      )}
    >
      {message !== undefined && <Phrases text={message} />}
    </p>
  );
}
