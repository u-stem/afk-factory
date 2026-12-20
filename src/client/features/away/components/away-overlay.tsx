import { CoffeeIcon } from "lucide-react";
import { AnimatePresence, m, type Variants } from "motion/react";
import { AlertDialog as AlertDialogPrimitive } from "radix-ui";
import { Fragment, useEffect, useLayoutEffect, useRef } from "react";

import { Phrases } from "@/client/components/phrases";
import { Button } from "@/client/components/ui/button";
import { useSidebar } from "@/client/components/ui/sidebar";
import type { AwayControl } from "@/client/features/away/hooks/use-away";
import {
  type AwayNote,
  awayNoteOf,
} from "@/client/features/away/lib/away-note";
import { useCommandPalette } from "@/client/hooks/use-command-palette";
import { useMinuteClock } from "@/client/hooks/use-minute-clock";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { focusOrMainHeading, isFocusLost } from "@/client/lib/main-content";
import {
  EASE_OUT,
  MOTION_BUTTON_TRANSITION,
  tapMotion,
} from "@/client/lib/motion";
import { AWAY_OVERLAY_ATTRIBUTE } from "@/client/lib/screen-busy";
import { cn } from "@/client/lib/utils";
import { formatReleaseTime } from "@/shared/date-format";
import { formatMinutes } from "@/shared/duration";

const VEIL_FADE = { duration: 0.35, ease: EASE_OUT } as const;

// 幕が下りる途中から、中身が上から順に現れる。戻るときは、幕と一緒にまとめて消える。
const CONTENT: Variants = {
  hidden: {},
  visible: { transition: { staggerChildren: 0.07, delayChildren: 0.12 } },
};

const PART: Variants = {
  hidden: { opacity: 0, y: 10 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.5, ease: EASE_OUT },
  },
};

/**
 * 離席中に、画面全体を覆う幕。中央に、経った時間と「離席から戻る」を置く。
 *
 * 離席を終える操作は、このボタンだけが持つ。通りがかりに触っても終わらないよう、Esc と外側のクリックでは閉じない。
 * 後ろの画面はぼかして残す。作業の続きがそこにあることが分かるようにするため。
 * 開いた瞬間のフォーカスは、ボタンではなく幕へ置く。「離席する」を Enter で押した手が、続けて押してしまうのを防ぐため。
 * 出すときに、スマホの引き出しと ⌘K を閉じる。幕の後ろに残ると、戻ったときに、前の操作の続きに見えるため。
 * 開いているダイアログは閉じず、その上に重ねる。入力の途中を、失わないため。
 * 移らずに幕が消えたときは、フォーカスを、幕を出す前の要素へ戻す。なければ本文の見出しへ移す。
 * 後ろの画面が自動で読み込み直されるのを、幕は止めない。そのため、印(`data-away-overlay`)で、ダイアログと区別する。
 *
 * @param control 離席の状態と操作。
 * @param stopped ファクトリーが止まっていることの知らせ(`factoryStatusLine`)。機能どうしは import できないので、アプリの枠が渡す。
 */
export function AwayOverlay({
  control,
  stopped,
}: {
  control: AwayControl;
  stopped: AwayNote | null;
}) {
  const reduceMotion = usePrefersReducedMotion();
  const content = useRef<HTMLDivElement>(null);
  const returnTarget = useRef<Element | null>(null);
  const { view } = control;
  const open = view !== null;
  const { setOpenMobile } = useSidebar();
  const { closeWithoutRestoringFocus, getReturnTarget } = useCommandPalette();

  // 幕が消えたときにフォーカスを戻す先を覚える。幕がフォーカスを受ける前に読むため、描画の直後に動かす。
  // ⌘K から始めたときは、パレットが閉じきる前に幕が出ることがある。そのときは、パレットが戻す先を引き継ぐ。
  useLayoutEffect(() => {
    if (!open) return;
    returnTarget.current = getReturnTarget() ?? document.activeElement;
  }, [open, getReturnTarget]);

  // 幕が出るとき、スマホの引き出しと ⌘K を閉じる。フォーカスは幕が受けるので、戻さない。
  useEffect(() => {
    if (!open) return;
    setOpenMobile(false);
    closeWithoutRestoringFocus();
  }, [open, setOpenMobile, closeWithoutRestoringFocus]);

  // 離席中は、⌘K などの、画面全体のキー操作を止める。
  useEffect(() => {
    if (!open) return;
    const stop = (event: KeyboardEvent) => {
      if (!event.metaKey && !event.ctrlKey) return;
      if (event.key.toLowerCase() !== "k") return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    window.addEventListener("keydown", stop, { capture: true });
    return () => window.removeEventListener("keydown", stop, { capture: true });
  }, [open]);

  return (
    <AlertDialogPrimitive.Root open={open}>
      <AnimatePresence>
        {view !== null && (
          <AlertDialogPrimitive.Portal key="away" forceMount>
            <AlertDialogPrimitive.Content
              ref={content}
              asChild
              forceMount
              onEscapeKeyDown={(event) => event.preventDefault()}
              onOpenAutoFocus={(event) => {
                event.preventDefault();
                content.current?.focus();
              }}
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                // 要約へ移ったときは、移った先の見出しがフォーカスを受けている。奪わない。
                // 移らずに幕が消えたときだけ、フォーカスが行き場を失う(body に落ちる)ので、元の要素へ戻す。
                // 元の要素がなければ見出しへ、下にダイアログがあれば、その中の要素へ戻る。
                // 下のダイアログは、フォーカスが行き場を失った間に中身が描き直されると、入力の欄ではなく、自分の外枠へフォーカスを移す。
                // 元の要素を含む要素に移っているのも、戻せていないとみなす。
                const active = document.activeElement;
                const target = returnTarget.current;
                if (
                  isFocusLost(active) ||
                  (active !== target && active?.contains(target) === true)
                ) {
                  focusOrMainHeading(target);
                }
                returnTarget.current = null;
              }}
            >
              <m.div
                {...{ [AWAY_OVERLAY_ATTRIBUTE]: "" }}
                className="fixed inset-0 z-[60] flex items-center justify-center bg-background/75 px-6 outline-none backdrop-blur-md"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={VEIL_FADE}
              >
                <AwayPanel
                  control={control}
                  stopped={stopped}
                  since={Date.parse(view.startedAt)}
                  counts={view.counts}
                  turnsOffAutoRun={view.turnsOffAutoRun}
                  reduceMotion={reduceMotion}
                />
              </m.div>
            </AlertDialogPrimitive.Content>
          </AlertDialogPrimitive.Portal>
        )}
      </AnimatePresence>
    </AlertDialogPrimitive.Root>
  );
}

// 幕の中身。1分ごとに描き直すのを、ここだけに留める。
function AwayPanel({
  control,
  stopped,
  since,
  counts: rawCounts,
  turnsOffAutoRun,
  reduceMotion,
}: {
  control: AwayControl;
  stopped: AwayNote | null;
  since: number;
  counts: { readonly turns: number; readonly progress: number };
  turnsOffAutoRun: boolean;
  reduceMotion: boolean;
}) {
  const now = useMinuteClock(true);
  // 0件のものは出さない。名前と件数の間は、字間ではなく余白で空ける。
  const counts = [
    { label: "進んだこと", count: rawCounts.progress },
    { label: "あなたの番", count: rawCounts.turns },
  ].filter((part) => part.count > 0);
  const note = awayNoteOf({
    returnFailed: control.returnFailed,
    stopped,
    autoRun: control.autoRun,
    turnsOffAutoRun,
  });
  return (
    <m.div
      className="flex flex-col items-center text-center"
      variants={CONTENT}
      initial={reduceMotion ? false : "hidden"}
      animate="visible"
    >
      <m.div variants={PART}>
        <AlertDialogPrimitive.Title className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
          <CoffeeIcon aria-hidden="true" className="size-4" />
          離席中
        </AlertDialogPrimitive.Title>
      </m.div>
      <AlertDialogPrimitive.Description asChild>
        <m.div variants={PART} className="mt-4 tabular-nums">
          <p className="text-5xl font-semibold tracking-tight">
            {formatMinutes(Math.max(0, now - since))}
          </p>
          <p className="mt-4 text-sm text-muted-foreground">
            {formatReleaseTime(new Date(since), new Date(now))} から
          </p>
          {counts.length > 0 && (
            <p className="mt-1 text-sm text-pretty text-muted-foreground">
              {counts.map((part, index) => (
                <Fragment key={part.label}>
                  {index > 0 && " · "}
                  {part.label}
                  <span className="ml-1">{part.count}件</span>
                </Fragment>
              ))}
            </p>
          )}
        </m.div>
      </AlertDialogPrimitive.Description>
      <m.div variants={PART} className="mt-10">
        <Button asChild size="lg" className={MOTION_BUTTON_TRANSITION}>
          <m.button
            type="button"
            // 戻る画面へ移り終えるまでの間に、2回押せないようにする。
            disabled={control.returning}
            onClick={control.finish}
            {...tapMotion(reduceMotion)}
          >
            離席から戻る
          </m.button>
        </Button>
      </m.div>
      {/* 注記の行は1つだけ(`awayNoteOf`)。読み上げの領域は、注記がないときも置いたままにする。後から出た文が読み上げられるため。 */}
      <div role="status">
        {note !== null && (
          <m.p
            variants={PART}
            className={cn(
              "mt-4 max-w-md text-[13px] text-pretty",
              note.tone === "action"
                ? "text-foreground"
                : "text-muted-foreground",
            )}
          >
            <Phrases text={note.text} />
          </m.p>
        )}
      </div>
    </m.div>
  );
}
