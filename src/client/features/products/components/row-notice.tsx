import type { LucideIcon } from "lucide-react";
import { m } from "motion/react";
import { type ReactNode, useId } from "react";

import { Phrases } from "@/client/components/phrases";
import { Button } from "@/client/components/ui/button";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";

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

/**
 * 一覧の行の中に、幅いっぱいで置く帯。行に付く、判断が要ることを出す。
 *
 * 角丸の箱を入れ子にせず、上の区切り線と淡い地で、行の中身と分ける。
 * 注意は色で示さない。アイコンと見出しの文で伝える(docs/ui/principles.md の「色」)。
 * アイコンは行のアイコンと同じ列に、見出し、本文、操作は行の名前の左端に揃える。左端は、アイコンの列と文の列の2つだけにする。
 * `actions` には、強い操作(`RowNoticeButton`)1つと、文の形のボタン(`RowTextButton`)を並べる。
 * `message` は、操作の下に出す知らせ(読み上げの領域など)。
 */
export function RowNotice({
  icon: Icon,
  title,
  children,
  actions,
  message,
}: {
  icon: LucideIcon;
  title: string;
  children: ReactNode;
  actions: ReactNode;
  message?: ReactNode;
}) {
  const titleId = useId();
  return (
    // 左右の余白とアイコンの後の隙間は、行(RowListItem)の中身と揃える。
    // 地は、ライトでも帯と分かり、ダークで重く見えない濃さにする(docs/ui/products.md の「行の下の表示」)。
    // 中の文は `Phrases` を通すので、包む側で `text-pretty` を付ける。
    <div
      role="group"
      aria-labelledby={titleId}
      className="flex gap-3 border-t border-border bg-muted/50 px-4 py-3 text-[13px] leading-5 text-pretty"
    >
      {/* 見出しの1行目の高さ(20px)の中央に置く。 */}
      <Icon
        aria-hidden="true"
        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
      />
      <div className="min-w-0 flex-1">
        <p id={titleId} className="font-medium">
          <Phrases text={title} />
        </p>
        <div className="mt-1.5">{children}</div>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          {actions}
        </div>
        {message}
      </div>
    </div>
  );
}
