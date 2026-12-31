import { ChevronRightIcon } from "lucide-react";
import { m } from "motion/react";
import type { ReactNode } from "react";

import { DisclosureBody } from "@/client/components/disclosure";
import { Phrases } from "@/client/components/phrases";
import type {
  DesignDisclosure,
  DisclosureKey,
} from "@/client/features/work-items/hooks/use-design-disclosure";
import { SIDEBAR_LABEL_TRANSITION } from "@/client/lib/motion";

/**
 * 押すと、下に中身を開く1行。設計の中の、畳んだ反論と、設計の全文が使う。
 *
 * @param props `name` は、開閉する所の名前。`disclosure` は、設計の中の開閉(`useDesignDisclosure`)。
 */
export function DesignFold({
  name,
  text,
  disclosure,
  children,
}: {
  name: DisclosureKey;
  text: string;
  disclosure: DesignDisclosure;
  children: ReactNode;
}) {
  const open = disclosure.isOpen(name);
  const bodyId = disclosure.bodyIdOf(name);
  return (
    <div>
      <div className="-mx-2">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={disclosure.toggleOf(name)}
          className="group/row flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left transition-[background-color] outline-none hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset active:bg-accent"
        >
          <span className="min-w-0 flex-1 text-sm/5 text-pretty">
            <Phrases text={text} />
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
