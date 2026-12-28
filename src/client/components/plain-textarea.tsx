import type { ComponentProps } from "react";

import { cn } from "@/client/lib/utils";

/**
 * 枠のない、複数行の入力欄。スマホの、書くことだけに使う画面で、紙に書くように使う。
 *
 * 高さは、中身に合わせて伸びる。文字の大きさは、使う側が決める。
 */
export function PlainTextarea({
  className,
  ...props
}: ComponentProps<"textarea">) {
  return (
    <textarea
      className={cn(
        "field-sizing-content block w-full resize-none bg-transparent wrap-anywhere outline-none placeholder:text-muted-foreground/80",
        className,
      )}
      {...props}
    />
  );
}
