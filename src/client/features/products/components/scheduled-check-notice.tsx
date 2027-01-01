import { TriangleAlertIcon } from "lucide-react";
import { m } from "motion/react";
import { useId } from "react";

import { PendingLabel } from "@/client/components/pending-label";
import { useOnPhone } from "@/client/components/phone-mode";
import { Button } from "@/client/components/ui/button";
import { WrappedText } from "@/client/components/wrapped-text";
import { CHECK_ACTION_LABELS } from "@/client/features/products/components/scheduled-check-action-buttons";
import { CommandCharacters } from "@/client/features/products/components/scheduled-check-command";
import { UnclearCommandNote } from "@/client/features/products/components/unclear-command-note";
import type { CheckActionControl } from "@/client/features/products/hooks/use-scheduled-check-actions";
import type { CheckNotice } from "@/client/features/products/lib/scheduled-check-view";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/** 承認してあるコマンドと、設定ファイルの新しいコマンド。 */
export type CommandChange = { readonly before: string; readonly after: string };

// コマンドの変わる前か、変わった後。地の色だけに頼らず、行の先頭の記号と、読み上げの名前でも伝える。
function CommandSide({
  label,
  sign,
  text,
  className,
}: {
  label: string;
  sign: string;
  text: string;
  className: string;
}) {
  return (
    <div role="group" aria-label={label} className={cn("px-3 py-1", className)}>
      {text.split("\n").map((line, index) => (
        <div key={index} className="flex gap-2">
          <span aria-hidden="true" className="shrink-0 select-none">
            {sign}
          </span>
          <span className="min-w-0 wrap-anywhere whitespace-pre-wrap">
            <CommandCharacters text={line} />
          </span>
        </div>
      ))}
    </div>
  );
}

function NoticeActions({
  actions,
  control: { running, pending, start },
}: {
  actions: CheckNotice["actions"];
  control: CheckActionControl;
}) {
  const reduceMotion = usePrefersReducedMotion();
  const waiting = running !== undefined;
  return actions.map((action, index) => (
    <Button
      key={action}
      asChild
      size="sm"
      variant={
        action === "approve" ? "default" : index === 0 ? "outline" : "ghost"
      }
      className={cn(
        "relative aria-disabled:cursor-not-allowed aria-disabled:opacity-50",
        MOTION_BUTTON_TRANSITION,
      )}
    >
      <m.button
        type="button"
        onClick={() => void start(action)}
        aria-disabled={waiting || undefined}
        aria-busy={running === action || undefined}
        {...(waiting ? {} : tapMotion(reduceMotion))}
      >
        <PendingLabel
          pending={pending && running === action}
          pendingText="処理中"
        >
          {CHECK_ACTION_LABELS[action]}
        </PendingLabel>
      </m.button>
    </Button>
  ));
}

/**
 * 点検の詳細のいちばん上に置く、点検できない理由と、そこで選べる操作。
 *
 * コマンドが変わったときは、承認してあるコマンドと、新しいコマンドを並べる。承認する操作は、ここだけに置く。新しいコマンドを見ないまま、承認させないためである。
 *
 * @param props.change コマンドが変わったときの、前と後。ほかの理由では undefined。
 */
export function ScheduledCheckNotice({
  notice: { text, actions },
  change,
  control,
}: {
  notice: CheckNotice;
  change: CommandChange | undefined;
  control: CheckActionControl;
}) {
  const titleId = useId();
  const onPhone = useOnPhone();
  return (
    <section
      aria-labelledby={titleId}
      className="rounded-xl border border-border bg-card px-4 py-3.5"
    >
      <h2
        id={titleId}
        className="flex gap-2.5 text-row font-semibold text-pretty"
      >
        <TriangleAlertIcon
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0"
        />
        <span className="min-w-0">
          <WrappedText text={text} />
        </span>
      </h2>
      {change !== undefined && (
        <div className="mt-3 max-h-80 overflow-y-auto rounded-lg border border-border font-mono text-note leading-5">
          <CommandSide
            label="前回承認したコマンド"
            sign="−"
            text={change.before}
            className="bg-[var(--diff-delete)]"
          />
          <CommandSide
            label="新しいコマンド"
            sign="+"
            text={change.after}
            className="bg-[var(--diff-add)]"
          />
        </div>
      )}
      {change !== undefined && (
        <UnclearCommandNote command={change.after} setting={null} />
      )}
      {!onPhone && actions.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          <NoticeActions actions={actions} control={control} />
        </div>
      )}
    </section>
  );
}
