import { AnimatePresence } from "motion/react";
import { useId } from "react";

import { WrappedText } from "@/client/components/wrapped-text";
import { BodyPart } from "@/client/features/work-items/components/attempt-frame";
import { useRunSandbox } from "@/client/features/work-items/hooks/use-run-sandbox";
import {
  isTroubled,
  sandboxViewOf,
} from "@/client/features/work-items/lib/run-sandbox";
import { cn } from "@/client/lib/utils";
import type { ContainerUsage, RunSandbox } from "@/shared/api-types";
import { formatByteSize } from "@/shared/byte-size";
import {
  CONTAINER_STATE_LABELS,
  SANDBOX_STATE_LABELS,
} from "@/shared/sandbox-text";

function ContainerRow({ container }: { container: ContainerUsage }) {
  const { name, state, memoryBytes } = container;
  return (
    <li className="col-span-full grid grid-cols-subgrid items-baseline py-1">
      <span className="min-w-0 truncate font-mono text-xs" title={name}>
        {name}
      </span>
      <span
        className={cn(
          isTroubled(state) ? "text-destructive" : "text-muted-foreground",
        )}
      >
        {CONTAINER_STATE_LABELS[state]}
      </span>
      <span className="text-right text-muted-foreground tabular-nums">
        {memoryBytes !== null && formatByteSize(memoryBytes)}
      </span>
    </li>
  );
}

// 見出しの行に様子とメモリ、下にコンテナの並びを置く。
function SandboxBox({ sandbox }: { sandbox: RunSandbox }) {
  const titleId = useId();
  const { fact, containers, note } = sandboxViewOf(sandbox);
  return (
    <section
      aria-labelledby={titleId}
      className="rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-note"
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <p id={titleId} className="font-medium">
          VM
        </p>
        <p className="text-muted-foreground">
          {SANDBOX_STATE_LABELS[sandbox.state]}
        </p>
        {fact !== undefined && (
          <p className="ml-auto text-muted-foreground tabular-nums">{fact}</p>
        )}
      </div>
      {containers.length > 0 && (
        <ul
          aria-label="コンテナ"
          className="mt-2 grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-6 border-t border-border pt-2"
        >
          {/* 同じサービスのコンテナが2つ以上あると、名前が重なる。行は状態を持たないので、順番も鍵に使う。 */}
          {containers.map((container, index) => (
            <ContainerRow
              key={`${index} ${container.name}`}
              container={container}
            />
          ))}
        </ul>
      )}
      {note !== undefined && (
        <p className="mt-1 text-pretty text-muted-foreground">
          <WrappedText text={note} />
        </p>
      )}
    </section>
  );
}

/**
 * 実行の回の中身に置く、VM の様子。Docker を使わない実行では、何も出さない。
 *
 * 描いている間だけ、サーバーに聞く。`asks` が偽の回(終わった回など。`mayUseSandbox`)では、聞かない。
 */
export function RunSandboxPart({
  itemId,
  asks,
}: {
  itemId: string;
  asks: boolean;
}) {
  const sandbox = useRunSandbox(itemId, asks);
  return (
    <AnimatePresence initial={false}>
      {sandbox !== null && (
        <BodyPart key="sandbox">
          <SandboxBox sandbox={sandbox} />
        </BodyPart>
      )}
    </AnimatePresence>
  );
}
