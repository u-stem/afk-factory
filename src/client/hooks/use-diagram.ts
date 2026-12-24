import { type RefObject, useLayoutEffect, useRef, useState } from "react";

import { diagramDrawer } from "@/client/lib/diagram-drawer";
import type { DiagramDrawing } from "@/client/lib/diagram-message";

/**
 * 図を描き、描けたら返すフック。
 *
 * 幅は、箱を画面に置いた時の1回だけ測る。後から画面の幅が変わっても、描き直さず、箱の中で横に動かして見る。
 * 前に描いた図は、最初の描画の前に出す。開き直したときに、待ちの表示を挟まないため。
 *
 * @param source Mermaid の文。
 * @returns `box` は、図を置く箱に付ける ref。`drawing` は、描いた図。描けなければ null、待つ間は undefined。
 */
export function useDiagram(source: string): {
  readonly box: RefObject<HTMLDivElement | null>;
  readonly drawing: DiagramDrawing | null | undefined;
} {
  const box = useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = useState<{
    readonly source: string;
    readonly drawing: DiagramDrawing | null;
  }>();
  useLayoutEffect(() => {
    const width = box.current?.clientWidth;
    if (width === undefined) return undefined;
    const known = diagramDrawer.peek(source, width);
    if (known !== undefined) {
      setDrawn({ source, drawing: known });
      return undefined;
    }
    let live = true;
    void diagramDrawer.draw(source, width).then((drawing) => {
      if (live) setDrawn({ source, drawing });
    });
    return () => {
      live = false;
    };
  }, [source]);
  // 文が替わった直後は、前の文の図を出さない。
  return { box, drawing: drawn?.source === source ? drawn.drawing : undefined };
}
