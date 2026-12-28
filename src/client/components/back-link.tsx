import { useRouter } from "@tanstack/react-router";
import { ChevronLeftIcon } from "lucide-react";
import { m } from "motion/react";

import { Button } from "@/client/components/ui/button";
import {
  unlinkNextScreen,
  useBackTarget,
} from "@/client/hooks/use-back-target";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import type { ScreenLink } from "@/client/lib/back-target";
import { isPlainClick } from "@/client/lib/click";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/**
 * 上の帯の左端に置く「戻る」。`Page` の `back` が置く。
 *
 * アプリの中の直前の画面から来ていれば、ブラウザの「戻る」と同じく履歴を戻り、その画面の見出しを名前にする。
 * 同じページのタブを移ってきたときは、タブの分も戻り、ページを開く前の画面へ着く。
 * わからなければ、`parent`(上の階層)へ移る。着いた画面の「戻る」は、ここではなく、さらに上の階層を指す。
 * 行き先が文字で見えるので、ツールチップは付けない。新しいタブで開くなどのクリックは、ブラウザに任せる。
 * `compact` では、狭い幅(sm 未満)で行き先の文字を隠し、矢印だけにする。読み上げの名前は変えない。
 */
export function BackLink({
  parent,
  compact = false,
}: {
  parent: ScreenLink;
  compact?: boolean;
}) {
  const router = useRouter();
  const reduceMotion = usePrefersReducedMotion();
  const target = useBackTarget(parent);

  return (
    // 右の「編集」と同じ、控えめなボタンの形と重さにする。
    // スマホの幅では、指で押せる高さ(44px)にする。長い見出しは1行で切る。
    <Button
      asChild
      variant="ghost"
      size="sm"
      className={cn(
        "max-w-[min(20rem,50vw)] text-[13px] max-md:h-11",
        // 矢印だけのときは、幅を 36px に詰める。高さは指で押せる 44px のまま保つ。
        compact && "max-sm:w-9 max-sm:has-[>svg]:px-0",
        MOTION_BUTTON_TRANSITION,
      )}
    >
      <m.a
        href={target.href}
        // 見える名前は行き先だけなので、読み上げでは「戻る」ことも伝える。
        aria-label={`${target.title}に戻る`}
        onClick={(event) => {
          if (event.defaultPrevented || !isPlainClick(event)) return;
          event.preventDefault();
          if (target.historySteps !== undefined) {
            router.history.go(-target.historySteps);
            return;
          }
          // 今の画面を結び付けると、着いた画面の「戻る」がここを指し、2つの画面を行き来するだけになる。
          unlinkNextScreen(new URL(target.href, window.location.href).pathname);
          router.history.push(target.href);
        }}
        {...tapMotion(reduceMotion)}
      >
        <ChevronLeftIcon className="size-3.5 text-muted-foreground" />
        <span className={cn("truncate", compact && "max-sm:sr-only")}>
          {target.title}
        </span>
      </m.a>
    </Button>
  );
}
