import type { LucideIcon } from "lucide-react";
import { m } from "motion/react";
import { type ReactNode, useId } from "react";

import { Phrases } from "@/client/components/phrases";
import { Button } from "@/client/components/ui/button";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/**
 * 帯の強い操作。枠線付き(`outline`)の小さなボタンにする。帯に1つだけ置く。
 *
 * `data-*` の属性は、そのまま `button` に渡す(フォーカスを移す先の目印など)。
 */
export function RowNoticeButton({
  children,
  onClick,
  "aria-label": ariaLabel,
  ...data
}: {
  children: ReactNode;
  onClick: () => void;
  "aria-label": string;
  [dataAttribute: `data-${string}`]: string;
}) {
  const reduceMotion = usePrefersReducedMotion();
  return (
    <Button
      asChild
      variant="outline"
      size="sm"
      className={MOTION_BUTTON_TRANSITION}
    >
      <m.button
        {...data}
        type="button"
        aria-label={ariaLabel}
        onClick={onClick}
        {...tapMotion(reduceMotion)}
      >
        {children}
      </m.button>
    </Button>
  );
}

// 帯の地。ライトでも帯と分かり、ダークで重く見えない濃さにする(docs/ui/products.md の「行の下の表示」)。
// 帯の後に続ける知らせ(`RowAlert`)も、同じ地にする。
const NOTICE_SURFACE = "bg-muted/50";

/**
 * 一覧の行の中に、幅いっぱいで置く帯。行に付く、判断が要ることを出す。行の中で、いつも最後に置く。
 *
 * 角丸の箱を入れ子にせず、上の区切り線と淡い地で、行の中身と分ける。
 * 注意は色で示さない。アイコンと見出しの文で伝える(docs/ui/principles.md の「色」)。
 * アイコンは行のアイコンと同じ列に、見出し、本文、操作は行の名前の左端に揃える。左端は、アイコンの列と文の列の2つだけにする。
 * `subject` は、帯が付く対象の名前(リポジトリの `owner/name`)。読み上げの名前の頭に足し、行が何本並んでも帯を見分けられるようにする。
 * `actions` には、強い操作(`RowNoticeButton`)1つと、文の形のボタン(`RowTextButton`)を並べる。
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
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          {actions}
        </div>
      </div>
    </div>
  );
}

/**
 * 行の下の表示の最後に置く、読み上げの領域(`role="alert"`)。操作に失敗した理由などを出す。
 *
 * 読み上げの領域は、文の前から置いておく。文がないときは、場所を取らない。
 * 帯や1行の小さな文が替わっても残るよう、それらの外(`StateSwap` の外)に置く。
 * `afterNotice` が真なら、帯の続きとして、帯と同じ地で出す。帯を行の最後に置く決まりを崩さないため。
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
