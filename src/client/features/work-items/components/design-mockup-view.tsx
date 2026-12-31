import { MaximizeIcon, XIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useLayoutEffect, useRef, useState } from "react";

import { Phrases } from "@/client/components/phrases";
import { Button } from "@/client/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogTitle,
  DialogTrigger,
} from "@/client/components/ui/dialog";
import { LimitPlaceNote } from "@/client/features/work-items/components/limit-place-note";
import { LoadFailed } from "@/client/features/work-items/components/load-failed";
import { useDesignMockup } from "@/client/features/work-items/hooks/use-design-mockup";
import { isFocusLost } from "@/client/lib/main-content";
import { EASE_OUT } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";
import {
  missingMockupText,
  MOCKUP_LABEL,
  MOCKUP_NOTE,
  mockupLimitPlaceText,
} from "@/shared/design-mockup-text";
import type { GateContent } from "@/shared/gate-review";

// 見本を描く、隔離した枠。隔離の決まりは `mockupDocument` にある。`srcDoc` には、`useDesignMockup` が作った文書だけを渡す。
// 見本は明るい配色で書かれるので、画面が暗い配色でも、枠の地を白にし、明るい配色で描く。
// `sandbox` は空にする。値を足すと、見本のスクリプトや移動が動く。
function MockupFrame({
  srcDoc,
  className,
}: {
  srcDoc: string;
  className: string;
}) {
  return (
    <iframe
      title={MOCKUP_LABEL}
      sandbox=""
      referrerPolicy="no-referrer"
      srcDoc={srcDoc}
      style={{ colorScheme: "light" }}
      className={cn("block w-full bg-white", className)}
    />
  );
}

// 見本を画面いっぱいに出すダイアログと、それを開くボタン。開閉の動きは、入力のダイアログ(`FormDialog`)と揃える。
// 「再読み込み」を押して読めたとき(`takesFocus`)は、ボタンが消えて行き場を失ったフォーカスを、開くボタンが受ける。
function EnlargeDialog({
  srcDoc,
  takesFocus,
}: {
  srcDoc: string;
  takesFocus: boolean;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (takesFocus && isFocusLost(document.activeElement)) {
      triggerRef.current?.focus();
    }
  }, [takesFocus]);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          ref={triggerRef}
          type="button"
          variant="ghost"
          size="sm"
          className="-my-1 -mr-2 text-muted-foreground"
        >
          <MaximizeIcon className="size-3.5" />
          大きく開く
        </Button>
      </DialogTrigger>
      <AnimatePresence>
        {open && (
          <DialogPrimitive.Portal forceMount>
            <DialogPrimitive.Overlay forceMount asChild>
              <m.div
                className="fixed inset-0 z-50 bg-black/50"
                initial={{ opacity: 0 }}
                animate={{
                  opacity: 1,
                  transition: { duration: 0.2, ease: EASE_OUT },
                }}
                exit={{
                  opacity: 0,
                  transition: { duration: 0.15, ease: EASE_OUT },
                }}
              />
            </DialogPrimitive.Overlay>
            <DialogPrimitive.Content
              forceMount
              asChild
              aria-describedby={undefined}
            >
              <m.div
                className="fixed inset-4 z-50 flex flex-col overflow-hidden rounded-lg border bg-background shadow-lg outline-none max-sm:inset-0 max-sm:rounded-none max-sm:border-0 max-sm:pb-[env(safe-area-inset-bottom)]"
                initial={{ opacity: 0, y: 8 }}
                animate={{
                  opacity: 1,
                  y: 0,
                  transition: { type: "spring", stiffness: 420, damping: 32 },
                }}
                exit={{
                  opacity: 0,
                  transition: { duration: 0.12, ease: EASE_OUT },
                }}
              >
                <div className="flex items-center gap-3 border-b px-4 py-2">
                  <DialogTitle className="min-w-0 flex-1 text-sm font-medium">
                    {MOCKUP_LABEL}
                  </DialogTitle>
                  <DialogClose asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label="閉じる"
                      className="-mr-2 shrink-0 text-muted-foreground"
                    >
                      <XIcon />
                    </Button>
                  </DialogClose>
                </div>
                <MockupFrame srcDoc={srcDoc} className="min-h-0 flex-1" />
              </m.div>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        )}
      </AnimatePresence>
    </Dialog>
  );
}

function DrawnMockup({ itemId, runId }: { itemId: string; runId: string }) {
  const { mockup, reload, reloaded } = useDesignMockup(itemId, runId);
  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">{MOCKUP_LABEL}</p>
        {mockup.kind === "ready" && (
          <EnlargeDialog srcDoc={mockup.document} takesFocus={reloaded} />
        )}
      </div>
      <p className="mt-0.5 text-note text-pretty text-muted-foreground">
        <Phrases text={MOCKUP_NOTE} />
      </p>
      {mockup.kind === "failed" ? (
        <div className="mt-2">
          <LoadFailed
            text="モックアップを読み込めませんでした"
            reloading={mockup.reloading}
            onReload={reload}
          />
        </div>
      ) : (
        // 読む間も、枠の場所を空けておく。見本が出たときに、下の承認のボタンが跳ばないようにするため。
        <div
          aria-busy={mockup.kind === "loading" || undefined}
          className="mt-2 h-[60svh] overflow-hidden rounded-lg border border-border bg-white"
        >
          {mockup.kind === "ready" && (
            <MockupFrame srcDoc={mockup.document} className="h-full" />
          )}
        </div>
      )}
    </div>
  );
}

/**
 * 設計の「画面と出力」の節の下に出す、画面のモックアップ。
 *
 * 見本は、隔離した枠の中に、決まった高さで出す。枠の中の高さは、スクリプトを止めているので測れない。「大きく開く」で、画面いっぱいに出す。
 * 見本がないときは、理由を1行で出す。画面がない変更だという理由は、エージェントが書いた文なので、書かれたとおりの文字で出す。
 *
 * 要件と、見本の記録のない設計には、何も出さない。
 *
 * @param props `gate` は、実行の文書。`itemId` と `runId` は、見本の HTML を読むのに使う。
 */
export function DesignMockup({
  gate,
  itemId,
  runId,
}: {
  gate: GateContent;
  itemId: string;
  runId: string;
}) {
  if (gate.document !== "design") return null;
  const { mockup, mockupVersion } = gate.content;
  if (mockup === null) return null;
  if (mockup.outcome === "drawn") {
    // 実行か見本の版が替わったら、前の見本を残さず、読むところから始める。承認のボタンの上に、違う見本を出さないため。
    return (
      <DrawnMockup
        key={`${runId}:${mockupVersion}`}
        itemId={itemId}
        runId={runId}
      />
    );
  }
  return (
    <div>
      <p className="text-xs text-muted-foreground">{MOCKUP_LABEL}</p>
      <p className="mt-0.5 text-note/relaxed wrap-anywhere">
        {mockup.outcome === "not_needed" ? (
          mockup.reason
        ) : (
          <Phrases text={missingMockupText(mockup)} />
        )}
      </p>
      <LimitPlaceNote text={mockupLimitPlaceText(mockup)} />
    </div>
  );
}
