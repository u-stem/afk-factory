import { type ReactNode, useId } from "react";

import { Phrases } from "@/client/components/phrases";
import { cn } from "@/client/lib/utils";

/**
 * 文の後に、操作のボタンを間を空けて並べる。狭い幅では、ボタンを次の行へ折り返す。
 */
export function StatusActions({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <p className={cn("flex flex-wrap items-center gap-x-2 gap-y-1", className)}>
      {children}
    </p>
  );
}

/**
 * 1行の小さな文を開いた中の、左に細い線を引いた1つのまとまり。
 *
 * 上から、頭の文(`lead`)、本文、記録の文(`note`)、操作(`actions`)の順に並べる。ないものは置かない。
 * 頭の文があるときだけ、まとまりを `group` にして、頭の文を名前に結ぶ。読み上げで、並びが頭の文に属すると分かるため。
 * 頭の文がないときは、役割を付けない。名前のないグループを、読み上げに増やさないため。
 */
export function RowStatusGroup({
  lead,
  body,
  note,
  actions,
}: {
  lead?: string | undefined;
  body: ReactNode;
  note?: string | undefined;
  actions?: ReactNode;
}) {
  const leadId = useId();
  return (
    <div
      {...(lead === undefined
        ? {}
        : { role: "group", "aria-labelledby": leadId })}
      className="mt-1.5 border-l border-border pl-3"
    >
      {lead !== undefined && (
        <p id={leadId} className="font-medium">
          <Phrases text={lead} />
        </p>
      )}
      <div className={lead === undefined ? undefined : "mt-1.5"}>{body}</div>
      {note !== undefined && (
        <p className="mt-1.5">
          <Phrases text={note} />
        </p>
      )}
      {actions !== undefined && (
        <StatusActions className="mt-1.5">{actions}</StatusActions>
      )}
    </div>
  );
}
