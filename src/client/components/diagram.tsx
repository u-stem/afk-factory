import type { ReactNode } from "react";

import { DiagramView } from "@/client/components/diagram-view";
import { useDiagram } from "@/client/hooks/use-diagram";
import { usePendingDelay } from "@/client/hooks/use-pending-delay";

/**
 * Mermaid の文を、図にして出す。描けなければ、元の文字を出す。
 *
 * @param props `source` は、Mermaid の文。`fallback` は、描けなかったときに出す元の文字。
 */
export function Diagram({
  source,
  fallback,
}: {
  source: string;
  fallback: ReactNode;
}) {
  const { box, drawing } = useDiagram(source);
  const waiting = usePendingDelay(drawing === undefined);
  return (
    <DiagramView
      drawing={drawing}
      source={source}
      waiting={waiting}
      fallback={fallback}
      boxRef={box}
    />
  );
}
