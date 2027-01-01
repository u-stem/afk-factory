import { ChevronRightIcon } from "lucide-react";
import { m } from "motion/react";
import type { ReactNode } from "react";

import { DisclosureBody } from "@/client/components/disclosure";
import { WrappedText } from "@/client/components/wrapped-text";
import { SIDEBAR_LABEL_TRANSITION } from "@/client/lib/motion";

/**
 * 押すと、下に中身を開く1行。
 *
 * @param props `text` は、行の文字。`open` は開いているか、`bodyId` は中身の `id`、`onToggle` は行を押したときに呼ぶ関数。
 */
export function FoldRow({
  text,
  open,
  bodyId,
  onToggle,
  children,
}: {
  text: string;
  open: boolean;
  bodyId: string;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div>
      <div className="-mx-2">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={onToggle}
          className="group/row flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left transition-[background-color] outline-none hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset active:bg-accent"
        >
          <span className="min-w-0 flex-1 text-sm/5 text-pretty">
            <WrappedText text={text} />
          </span>
          <m.span
            aria-hidden="true"
            className="inline-flex h-5 shrink-0 items-center text-muted-foreground"
            initial={false}
            animate={{ rotate: open ? 90 : 0 }}
            transition={SIDEBAR_LABEL_TRANSITION}
          >
            <ChevronRightIcon className="size-4" />
          </m.span>
        </button>
      </div>
      <DisclosureBody bodyId={bodyId} show={open}>
        {children}
      </DisclosureBody>
    </div>
  );
}
