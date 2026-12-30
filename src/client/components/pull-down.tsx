import {
  m,
  type MotionValue,
  type TargetAndTransition,
  useTransform,
} from "motion/react";
import { Dialog as DialogPrimitive } from "radix-ui";
import type { ComponentProps, ReactNode } from "react";

import type { PullDown } from "@/client/hooks/use-pull-down";
import { EASE_OUT, SHEET_EXIT } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

// 開くときに、面が下から動く長さ。この間は、引いた面の形(角丸と影)にしない。
const RISE = 8;
const CORNER = "32px";
// 引いた面と、後ろの画面の境目。暗い配色では、影だけでは見えないので、線も引く。
const EDGE_SHADOW = "0 -1px 0 var(--border), 0 -12px 40px rgb(0 0 0 / 0.18)";

/** 画面いっぱいの面と、入力のダイアログの、後ろの幕。面を下へ引くと、引いた分だけ薄くなる。 */
export function PullDownBackdrop({ pull }: { pull: PullDown }) {
  const opacity = useTransform(pull.y, (y) =>
    y <= RISE ? 1 : Math.max(0, 1 - y / window.innerHeight),
  );
  return (
    <DialogPrimitive.Overlay forceMount asChild>
      <m.div
        className="fixed inset-0 z-50"
        initial={{ opacity: 0 }}
        animate={{
          opacity: 1,
          transition: { duration: 0.2, ease: EASE_OUT },
        }}
        // 払って閉じるときは、面が抜けるのに合わせて薄くなるので、ここでは消さない。
        exit={
          pull.leaving
            ? { opacity: 1 }
            : { opacity: 0, transition: { duration: 0.15, ease: EASE_OUT } }
        }
      >
        <m.div className="absolute inset-0 bg-black/50" style={{ opacity }} />
      </m.div>
    </DialogPrimitive.Overlay>
  );
}

/**
 * 画面いっぱいの面と、入力のダイアログの枠。開閉の動きと、下へ引く動きを持つ。
 *
 * 下へ払って閉じられるときは、上端につまみを置く。引いている間は、上の角を丸め、後ろの画面との境目を付ける。
 *
 * @param pull 下へ引く動き(`usePullDown`)。
 * @param exit 払わずに閉じたときの動き。
 */
export function PullDownPane({
  pull,
  exit,
  style,
  className,
  children,
  ...props
}: Omit<ComponentProps<typeof m.div>, "children" | "exit"> & {
  pull: PullDown;
  exit: TargetAndTransition;
  children: ReactNode;
}) {
  // 角と影は、値だけを変数で渡し、使うかはクラスで決める。style に書くと、開いたまま幅が広がったときに、窓の角が四角いまま残る。
  const edge: Record<`--${string}`, MotionValue<string>> = {
    "--pull-corner": useTransform(pull.y, [RISE, 64], ["0px", CORNER]),
    "--pull-shadow": useTransform<number, string>(pull.y, (y) =>
      y > RISE ? EDGE_SHADOW : "none",
    ),
  };
  return (
    <m.div
      {...props}
      style={{ ...style, ...edge, y: pull.y }}
      className={cn(
        className,
        pull.enabled &&
          "rounded-t-(--pull-corner)! [box-shadow:var(--pull-shadow)]!",
      )}
      // 開くときは大きさを変えない。Chrome は、大きさが動き続けた箱の中身を、縮んだときの大きさで描いたまま使い続ける。
      // すると、乗せて色が変わった項目だけが描き直されて、持ち上がったように見える。
      initial={{ opacity: 0, y: RISE }}
      animate={{
        opacity: 1,
        y: 0,
        transition: { type: "spring", stiffness: 420, damping: 32 },
      }}
      exit={
        pull.leaving ? { y: window.innerHeight, transition: SHEET_EXIT } : exit
      }
    >
      {pull.enabled && (
        <div
          aria-hidden="true"
          className="absolute top-[calc(var(--viewport-top,0px)+env(safe-area-inset-top)+0.375rem)] left-1/2 h-[5px] w-9 -translate-x-1/2 rounded-full bg-muted-foreground/40"
        />
      )}
      {children}
    </m.div>
  );
}
