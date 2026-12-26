import { useRouter } from "@tanstack/react-router";
import { ChevronLeftIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";

import { QuietTooltip } from "@/client/components/quiet-tooltip";
import { Button } from "@/client/components/ui/button";
import { useBackTarget } from "@/client/hooks/use-back-target";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import type { ScreenLink } from "@/client/lib/back-target";
import { isPlainClick } from "@/client/lib/click";
import {
  MOTION_BUTTON_TRANSITION,
  SELECTION_FADE,
  tapMotion,
} from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/**
 * 上の帯の左端に置く「戻る」。`Page` の `back` が置く。
 *
 * アプリの中の直前の画面から来ていれば、ブラウザの「戻る」と同じく履歴を戻り、その画面の見出しを名前にする。
 * 同じページのタブを移ってきたときは、タブの分も戻り、ページを開く前の画面へ着く。
 * わからなければ、`parent`(上の階層)へ移る。
 * 行き先が文字で見える間は、ツールチップを付けない。新しいタブで開くなどのクリックは、ブラウザに任せる。
 * `compact` では、狭い幅(sm 未満)で行き先の文字を隠し、矢印だけにする。
 * `collapsed` の間は、どの幅でも矢印だけにし、行き先はツールチップで出す。右に今の画面の題が並び、どちらを開いているのか分からなくなるため。
 * どちらも、読み上げの名前は変えない。
 */
export function BackLink({
  parent,
  compact = false,
  collapsed = false,
}: {
  parent: ScreenLink;
  compact?: boolean;
  collapsed?: boolean;
}) {
  const router = useRouter();
  const reduceMotion = usePrefersReducedMotion();
  const target = useBackTarget(parent);
  // 見える名前は行き先だけなので、読み上げでは「戻る」ことも伝える。
  const name = `${target.title}に戻る`;

  return (
    <QuietTooltip content={name} enabled={collapsed} side="bottom">
      {/* 右の「編集」と同じ、控えめなボタンの形と重さにする。 */}
      {/* スマホの幅では、指で押せる高さ(44px)にする。長い見出しは1行で切る。 */}
      <Button
        asChild
        variant="ghost"
        size="sm"
        className={cn(
          "max-w-[min(20rem,50vw)] text-[13px] max-md:h-11",
          // 矢印だけのときは、幅を 36px に詰める。高さは指で押せる 44px のまま保つ。
          compact && "max-sm:w-9 max-sm:has-[>svg]:px-0",
          collapsed && "w-9 has-[>svg]:px-0",
          MOTION_BUTTON_TRANSITION,
        )}
      >
        <m.a
          href={target.href}
          aria-label={name}
          onClick={(event) => {
            if (event.defaultPrevented || !isPlainClick(event)) return;
            event.preventDefault();
            if (target.historySteps !== undefined) {
              router.history.go(-target.historySteps);
              return;
            }
            router.history.push(target.href);
          }}
          {...tapMotion(reduceMotion)}
        >
          <ChevronLeftIcon className="size-3.5 text-muted-foreground" />
          {/* 同じ場所に今の題が出るので、文字はすぐ消す。重なって読めない間を作らないため。戻るときは、題が消えた後に、静かに現れる。 */}
          <AnimatePresence initial={false}>
            {!collapsed && (
              <m.span
                key="title"
                className={cn("truncate", compact && "max-sm:sr-only")}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0, transition: { duration: 0 } }}
                transition={SELECTION_FADE}
              >
                {target.title}
              </m.span>
            )}
          </AnimatePresence>
        </m.a>
      </Button>
    </QuietTooltip>
  );
}
